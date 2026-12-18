# Model-driven configuration and business analysis

The Web Worker runs the parser, model registry and rule engine locally.

## Runtime flow

`vendor MML -> parser adapter -> model normalizer -> Configuration IR -> relation builder -> business rule engine -> analysis result`

Vendor commands and source fields exist only in `Command_Mapping` and `Attribute`. The business rule engine reads normalized entities, attributes, and relations only.

## Excel template

`Model_Info` is a vertical key-value sheet: column A contains field names and column B contains editable values. Other sheets use their first row as headers, with data beginning at row 2. Completely empty rows are ignored. Imports also accept the legacy horizontal `Model_Info` layout.

The downloadable Excel template includes a comment on each field name, explaining its purpose and relevant allowed values.

| Sheet             | Columns                                                                                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Model_Info`      | `model_id`, `model_name`, `vendor`, `ne_type`, `product`, `software_min`, `software_max`, `model_version`, `status`, `description`                                  |
| `Entity`          | `entity_id`, `entity_name`, `key_field`, `entity_type`, `description`                                                                                               |
| `Attribute`       | `entity_id`, `attribute_id`, `source_field`, `data_type`, `required`, `default`, `transform`, `enum_group`, `description`                                           |
| `Relation`        | `relation_id`, `source_entity`, `source_attribute`, `relation_type`, `target_entity`, `target_attribute`, `cardinality`, `relation_entity`, `description`           |
| `Command_Mapping` | `command_pattern`, `operation`, `entity_id`, `parser_type`, `key_mapping`, `description`                                                                            |
| `Enum`            | `enum_group`, `raw_value`, `normalized_value`, `description`                                                                                                        |
| `Business_Rule`   | `business_id`, `business_name`, `rule_group`, `rule_id`, `object_type`, `entity`, `attribute`, `relation`, `operator`, `value`, `required`, `weight`, `description` |

`Business_Rule` is optional during imports; all other sheets are required. An imported model always starts as `INACTIVE`, regardless of the status in the source file. Activation validates the model first. Only one version of the same logical `model_id` can be active at a time.

## Workspace

Save a .mmlproj file to retain the registry with the configuration snapshots. Active versions are protected from deletion. The resolver requires an active model. Analyzing a selected snapshot does not switch the current configuration. For old databases see [Migration](MIGRATION.md).

## Frontend

- **Model Management** is a child function of the existing **MML Configuration** module. It provides model/version status metrics, an active/inactive switch, model detail tabs, validation/delete actions, and an in-page import dialog with cell-level error display and Excel/JSON template downloads.
- **Business Analysis** is another child function of **MML Configuration**. It accepts pasted MML, a local `.mml`/`.txt` file, or an existing configuration snapshot and displays business cards, completeness, missing rules, evidence, normalized entities, relations, and warnings.
- Both pages use the existing MML module sidebar, Element Plus theme tokens, dark-mode implementation, responsive workspace layout, and Chinese/English i18n setup.

## Schemas and examples

- `docs/schemas/network-element-model.schema.json`
- `docs/schemas/configuration-ir.schema.json`
- `examples/test_ne_model.json`
- `examples/test_ne_config.mml`

## Current limitations

- Runtime syntax is MML only; additional vendor syntax adapters can be added without changing the rule engine.
- `split(...)` is the only transform expression implemented. It is intentionally not an executable DSL.
- Business rules are stored in the imported model JSON but evaluated by an independent IR-only engine. A separately versioned business-model repository can be added when cross-NE rule reuse is required.
- Runtime relations are built in memory; no graph database or graph visualization library is introduced.
