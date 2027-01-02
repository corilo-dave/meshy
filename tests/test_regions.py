from meshy.regions import REGIONS, country_of, doubt

CANADA, EUROPE = (910.525, 62.5, 7, 5), (869.618, 62.5, 8, 8)


def test_the_country_of_a_place():
    assert country_of(49.25, -123.12) == "CA"
    assert country_of(52.37, 4.9) == "NL"
    assert country_of(-16.8, -179.99) == "FJ"  # across the date line


def test_a_region_is_only_doubted_where_it_is_certain():
    assert doubt(*CANADA, "CA") == doubt(*EUROPE, "NL") == ""
    assert doubt(*EUROPE, "CA") == doubt(*CANADA, "DE") == "elsewhere"
    # Neighbours may have agreed on any that is near, and 433 MHz is used in many places.
    assert doubt(927.875, 62.5, 7, 5, "CA") == doubt(433.65, 62.5, 8, 8, "US") == ""
    # Without a town, or in a country that we know nothing of
    assert doubt(*EUROPE, "") == doubt(*EUROPE, "IN") == ""
    assert doubt(910.525, 250.0, 10, 5, "CA") == "unknown"
    assert doubt(0, 0, 0, 0, "CA") == ""  # not read yet
    for r in REGIONS:
        assert doubt(r.frequency, r.bandwidth, r.spreading, r.coding, "") == ""
