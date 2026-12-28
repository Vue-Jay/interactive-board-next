"""Exact public references for long cuts; the geometry source is never mutated."""
from ink_fragment_wire import compact_fragments


def decode(source, parts):
    points=[]
    for part in parts:
        if isinstance(part,dict):
            points.extend(source[part["start"]:part["end"]])
        else:
            points.append(tuple(part))
    return points


def test_compact_fragment_geometry_matches_literals_and_source_ranges():
    source=[(i/8,i%3) for i in range(6000)]
    left=source[:1200]+[(150.125,.125)]
    right=[(152.49,1.23)]+source[1220:]
    wire=compact_fragments(source,[("l",left),("r",right)])
    assert decode(source,wire["l"])==left
    assert decode(source,wire["r"])==right
    assert len(wire["l"])==2 and len(wire["r"])==2
    assert compact_fragments(source,[("all",source)])=={"all":[{"start":0,"end":6000}]}


def test_duplicate_points_are_encoded_losslessly_even_if_a_span_cannot_be_used():
    source=[(0,0),(1,1),(0,0),(1,1),(2,2)]
    runs=[("a",[(0,0),(1,1),(.1,.2)]),("b",[(0,0),(1,1),(2,2),(0,0)])]
    wire=compact_fragments(source,runs)
    assert all(decode(source,wire[key])==points for key,points in runs)
