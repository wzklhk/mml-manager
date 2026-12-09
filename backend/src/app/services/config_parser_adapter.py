"""Adapter from vendor command text to syntax-only parsed commands.

The legacy parser remains untouched. ADD/SET statements still pass through it;
the adapter only generalizes command discovery so model-defined verbs such as
RMV can participate in normalization.
"""

import re
from collections.abc import Iterable

from ..domain.configuration import ParsedCommand
from ..mml_parser import parse_any_command, parse_key_value_pairs


def _split_statements(text: str) -> Iterable[str]:
    start = 0
    quote: str | None = None
    index = 0
    while index < len(text):
        char = text[index]
        if quote:
            if char == quote:
                if index + 1 < len(text) and text[index + 1] == quote:
                    index += 2
                    continue
                quote = None
            elif char == "\\" and index + 1 < len(text):
                index += 2
                continue
        elif char in {"'", '"'}:
            quote = char
        elif char == ";":
            statement = text[start : index + 1].strip()
            if statement:
                yield statement
            start = index + 1
        index += 1


def parse_vendor_commands(text: str) -> list[ParsedCommand]:
    commands: list[ParsedCommand] = []
    for statement in _split_statements(text):
        legacy = parse_any_command(statement)
        if not legacy:
            # Preserve the legacy parser's ability to skip banner/preamble text
            # before the first ADD/SET statement in a file.
            legacy_start = re.search(r"(?is)\b(?:ADD|SET)\s+[^:]+\s*:", statement)
            if legacy_start:
                legacy = parse_any_command(statement[legacy_start.start() :])
        if legacy:
            commands.append(
                ParsedCommand(
                    command=f"{legacy['cmd_type']} {legacy['table']}",
                    params=legacy["values"],
                )
            )
            continue
        match = re.match(r"^\s*([^:]+?)\s*:\s*(.*?)\s*;\s*$", statement, re.S)
        if match:
            commands.append(
                ParsedCommand(
                    command=" ".join(match.group(1).split()),
                    params=parse_key_value_pairs(match.group(2)),
                )
            )
    return commands
