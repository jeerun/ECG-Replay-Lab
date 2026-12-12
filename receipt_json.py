"""Exact comparison for QNX records round-tripped through browser JSON."""

def same_json(value, expected):
    """JSON numbers may be ints or floats after a browser round trip. Booleans remain distinct."""
    if isinstance(expected, dict):
        return isinstance(value, dict) and value.keys()==expected.keys() and all(
            same_json(value[key], reference) for key, reference in expected.items())
    if isinstance(expected, list):
        return isinstance(value, list) and len(value)==len(expected) and all(
            same_json(actual, reference) for actual, reference in zip(value, expected))
    if type(expected) in (float, int):
        return type(value) in (float, int) and value==expected
    return type(value) is type(expected) and value==expected
