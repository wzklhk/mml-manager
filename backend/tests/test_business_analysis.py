import json

import pytest
from fastapi.testclient import TestClient

from app.domain.model import BusinessRule, NetworkElementModel
from app.main import app
from app.services import mml as mml_service
from app.services.business_rule_engine import analyze_businesses
from app.services.config_normalize import normalize_mml
from tests.model_fixtures import model_dict


MML = """
ADD APN:APN="test-apn",TYPE=0,PCRFID="TEST_POLICY_01",SERVICEID="1001,1002";
ADD PCRF:PCRFID="TEST_POLICY_01",IP="10.10.10.1";
ADD SERVICE:SERVICEID="1001",NAME="Test Service A";
ADD SERVICE:SERVICEID="1002",NAME="Test Service B";
"""


def business_rules():
    return [
        {
            "business_id": "TEST_DATA_SERVICE",
            "business_name": "Test Data Service",
            "rule_group": "G1",
            "rule_id": "I1",
            "object_type": "ENTITY",
            "entity": "APN",
            "attribute": "",
            "relation": "",
            "operator": "EXISTS",
            "value": None,
            "required": True,
            "weight": 1,
            "description": "",
        },
        {
            "business_id": "TEST_DATA_SERVICE",
            "business_name": "Test Data Service",
            "rule_group": "G1",
            "rule_id": "I2",
            "object_type": "ATTRIBUTE",
            "entity": "APN",
            "attribute": "apn_type",
            "relation": "",
            "operator": "EQ",
            "value": "TEST_DATA",
            "required": True,
            "weight": 1,
            "description": "",
        },
        {
            "business_id": "TEST_POLICY_SERVICE",
            "business_name": "Test Policy Controlled Service",
            "rule_group": "G1",
            "rule_id": "P1",
            "object_type": "RELATION",
            "entity": "APN",
            "attribute": "",
            "relation": "CONTROLLED_BY",
            "operator": "EXISTS",
            "value": "PCRF",
            "required": True,
            "weight": 2,
            "description": "",
        },
        {
            "business_id": "TEST_POLICY_SERVICE",
            "business_name": "Test Policy Controlled Service",
            "rule_group": "G1",
            "rule_id": "P2",
            "object_type": "RELATION",
            "entity": "APN",
            "attribute": "",
            "relation": "CONTROLLED_BY",
            "operator": "EXISTS",
            "value": "OCS",
            "required": False,
            "weight": 1,
            "description": "",
        },
    ]


def test_business_rules_match_and_report_optional_completeness():
    raw = model_dict()
    raw["business_rules"] = business_rules()
    model = NetworkElementModel.from_dict(raw)
    ir = normalize_mml(MML, model)
    results = {item.business_id: item for item in analyze_businesses(model.business_rules, ir)}

    assert results["TEST_DATA_SERVICE"].matched is True
    assert results["TEST_DATA_SERVICE"].completeness == 100
    assert results["TEST_POLICY_SERVICE"].status == "MATCHED"
    assert results["TEST_POLICY_SERVICE"].matched_required_count == 1
    assert results["TEST_POLICY_SERVICE"].matched_optional_count == 0
    assert results["TEST_POLICY_SERVICE"].completeness == pytest.approx(66.67)
    assert results["TEST_POLICY_SERVICE"].missing_rules == ["P2"]
    assert "CONTROLLED_BY" in results["TEST_POLICY_SERVICE"].related_relations


def test_rule_groups_use_and_within_group_and_or_between_groups():
    raw = model_dict()
    raw["business_rules"] = [
        {**business_rules()[0], "business_id": "ALT", "business_name": "Alternative", "rule_group": "G1"},
        {
            **business_rules()[1],
            "business_id": "ALT",
            "business_name": "Alternative",
            "rule_group": "G1",
            "value": "TEST_VOICE",
        },
        {
            **business_rules()[0],
            "business_id": "ALT",
            "business_name": "Alternative",
            "rule_group": "G2",
            "rule_id": "A3",
        },
    ]
    model = NetworkElementModel.from_dict(raw)
    result = analyze_businesses(model.business_rules, normalize_mml(MML, model))[0]

    assert result.matched is True
    assert result.matched_rules == ["A3"]


@pytest.mark.parametrize(
    ("operator", "value", "matched"),
    [
        ("EQ", "TEST_DATA", True),
        ("NE", "TEST_VOICE", True),
        ("IN", "TEST_VOICE,TEST_DATA", True),
        ("NOT_IN", ["TEST_VOICE", "TEST_PRIVATE"], True),
        ("CONTAINS", "DATA", True),
        ("MATCH", "^TEST_", True),
        ("NOT_NULL", None, True),
        ("NOT_EXISTS", None, False),
    ],
)
def test_attribute_operators(operator, value, matched):
    model = NetworkElementModel.from_dict(model_dict())
    ir = normalize_mml(MML, model)
    rule = BusinessRule(
        business_id="OPS",
        business_name="Operators",
        rule_group="G1",
        rule_id="R1",
        object_type="ATTRIBUTE",
        entity="APN",
        attribute="apn_type",
        operator=operator,
        value=value,
    )
    assert analyze_businesses([rule], ir)[0].matched is matched


@pytest.mark.parametrize(("operator", "value"), [("GT", 8), ("GTE", 9), ("LT", 10), ("LTE", 9)])
def test_numeric_operators(operator, value):
    raw = model_dict()
    raw["attributes"].append(
        {
            "entity_id": "APN",
            "attribute_id": "qci",
            "source_field": "QCI",
            "data_type": "integer",
            "required": False,
            "default": None,
            "transform": "",
            "enum_group": "",
            "description": "",
        }
    )
    model = NetworkElementModel.from_dict(raw)
    ir = normalize_mml(MML.replace("TYPE=0", "TYPE=0,QCI=9"), model)
    rule = BusinessRule(
        business_id="OPS",
        business_name="Operators",
        rule_group="G1",
        rule_id="R1",
        object_type="ATTRIBUTE",
        entity="APN",
        attribute="qci",
        operator=operator,
        value=value,
    )
    assert analyze_businesses([rule], ir)[0].matched is True


def test_business_analysis_api_requires_active_model_and_returns_ir():
    raw = model_dict()
    raw["business_rules"] = business_rules()
    content = json.dumps(raw).encode()
    with TestClient(app) as client:
        imported = client.post("/api/models/import", files={"file": ("business.json", content, "application/json")})
        record_id = imported.json()["id"]
        draft_response = client.post(
            "/api/business-analysis",
            json={"model_id": record_id, "config_source": MML, "config_type": "mml"},
        )
        assert draft_response.status_code == 400

        client.post(f"/api/models/{record_id}/status", json={"active": True})
        response = client.post(
            "/api/business-analysis",
            json={"model_id": "TEST_NE_MODEL", "config_source": MML, "config_type": "mml"},
        )
        business_models = client.get("/api/business-models").json()["business_models"]

    assert response.status_code == 200
    assert len(response.json()["entities"]) == 4
    assert len(response.json()["relations"]) == 3
    assert {item["status"] for item in response.json()["businesses"]} == {"MATCHED"}
    assert business_models[0]["businesses"][0]["business_id"] == "TEST_DATA_SERVICE"


def test_business_analysis_can_use_an_existing_configuration_snapshot():
    raw = model_dict()
    raw["business_rules"] = business_rules()
    snapshot = mml_service.import_mml_text(MML, "existing.mml")["snapshot"]
    with TestClient(app) as client:
        imported = client.post(
            "/api/models/import",
            files={"file": ("snapshot-model.json", json.dumps(raw).encode(), "application/json")},
        )
        record_id = imported.json()["id"]
        client.post(f"/api/models/{record_id}/status", json={"active": True})
        response = client.post(
            "/api/business-analysis",
            json={"model_id": record_id, "snapshot_id": snapshot["id"], "config_type": "mml"},
        )

    assert response.status_code == 200
    assert len(response.json()["entities"]) == 4
    assert response.json()["businesses"][0]["status"] == "MATCHED"
