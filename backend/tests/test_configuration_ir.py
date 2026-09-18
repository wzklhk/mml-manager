from app.domain.model import NetworkElementModel
from app.services.config_normalize import normalize_mml
from app.services.config_parser_adapter import parse_vendor_commands
from tests.model_fixtures import model_dict


MML = """
ADD APN:APN="test-apn",TYPE=0,PCRFID="TEST_POLICY_01",SERVICEID="1001,1002";
ADD PCRF:PCRFID="TEST_POLICY_01",IP="10.10.10.1";
ADD SERVICE:SERVICEID="1001",NAME="Test Service A";
ADD SERVICE:SERVICEID="1002",NAME="Test Service B";
"""


def test_adapter_reuses_legacy_syntax_and_adds_model_defined_verbs():
    parsed = parse_vendor_commands('ADD APN:APN="test-apn"; RMV APN:APN="old";')

    assert [item.command for item in parsed] == ["ADD APN", "RMV APN"]
    assert parsed[1].params == {"APN": "old"}


def test_enum_reference_reference_list_and_many_to_many_normalization():
    result = normalize_mml(MML, NetworkElementModel.from_dict(model_dict()))
    apn = next(item for item in result.entities if item.entity_type == "APN")
    edges = {(item.relation_type, item.target_entity, item.target_key) for item in result.relations}

    assert apn.attributes["apn_type"] == "TEST_DATA"
    assert apn.attributes["service_list"] == ["1001", "1002"]
    assert ("CONTROLLED_BY", "PCRF", "TEST_POLICY_01") in edges
    assert ("USES", "SERVICE", "1001") in edges
    assert ("USES", "SERVICE", "1002") in edges
    assert result.warnings == []


def test_association_entity_keeps_relationship_attributes():
    text = (
        MML
        + """
    ADD APN SERVICE BINDING:BINDINGID="test-apn:1001",APN="test-apn",SERVICEID="1001",PRIORITY=7;
    """
    )
    result = normalize_mml(text, NetworkElementModel.from_dict(model_dict()))
    binding = next(item for item in result.entities if item.entity_type == "APN_SERVICE_BINDING")
    binding_edges = [item for item in result.relations if item.source_entity == "APN_SERVICE_BINDING"]

    assert binding.attributes["priority"] == 7
    assert {(item.relation_type, item.target_entity) for item in binding_edges} == {
        ("BELONGS_TO", "APN"),
        ("USES", "SERVICE"),
    }
    assert all(item.relation_entity == "APN_SERVICE_BINDING" for item in binding_edges)


def test_unknown_inputs_and_missing_targets_return_warnings_without_crashing():
    text = """
    ADD APN:APN="test-apn",TYPE=99,PCRFID="MISSING";
    ADD UNKNOWN:ID=1;
    RMV APN:APN="old";
    """
    result = normalize_mml(text, NetworkElementModel.from_dict(model_dict()))

    assert any("未知枚举 APN_TYPE=99" in warning for warning in result.warnings)
    assert any("引用目标不存在" in warning for warning in result.warnings)
    assert any("未知命令: ADD UNKNOWN" in warning for warning in result.warnings)
    assert next(item for item in result.entities if item.entity_key == "old").operation == "DELETE"


def test_all_cardinalities_and_cyclic_references_are_bounded():
    raw = model_dict()
    raw["relations"] = []
    for cardinality in ("1:1", "1:N", "N:1", "N:M"):
        raw["relations"].append(
            {
                "relation_id": f"R_{cardinality}",
                "source_entity": "APN",
                "source_attribute": "pcrf_id",
                "relation_type": "REFERENCES",
                "target_entity": "PCRF",
                "target_attribute": "id",
                "cardinality": cardinality,
                "relation_entity": "",
                "description": "",
            }
        )
    result = normalize_mml(MML, NetworkElementModel.from_dict(raw))
    assert {item.cardinality for item in result.relations} == {"1:1", "1:N", "N:1", "N:M"}
