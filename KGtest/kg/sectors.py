"""Macro-sector layer: groups the 112 themes into broader sectors.

No sector data exists in the repo, so this is a hand-made mapping keyed by theme slug.
Every theme slug must appear exactly once (tests check this; the snapshot warns about unmapped themes).
"""
from __future__ import annotations

SECTORS: dict[str, list[str]] = {
    "Capital Goods & Industrials": [
        "cables-wires", "cnc-machines-machine-tools", "industrial-automation-controls", "bearings",
        "forgings-castings", "abrasives-refractories", "pumps-valves-compressors",
        "process-equipment-boilers", "cranes-material-handling", "pre-engineered-buildings-structures",
        "power-t-d-equipment", "tractors-farm-equipment",
    ],
    "Technology & Telecom": [
        "optical-fibre-telecom-gear", "telecom-services-towers", "ems-electronic-manufacturing",
        "semiconductor-electronic-components", "it-er-d-and-niche-services",
        "software-products-saas-analytics", "bpo-cx-healthcare-bpm",
    ],
    "Consumer Durables & Lifestyle": [
        "led-lighting", "air-conditioning-cooling", "white-goods-small-appliances", "watches-eyewear",
        "luggage-helmets-safety-gear", "furniture-home-decor", "stationery-toys-gifting",
    ],
    "Internet & Fintech": [
        "quick-commerce-e-commerce-consumer-internet", "fintech-payments",
    ],
    "Financials": [
        "brokers-capital-market-infra", "amc-wealth-management", "credit-rating-agencies",
        "gold-loan-microfinance", "small-finance-niche-lenders", "housing-finance", "insurance-insurtech",
    ],
    "Defence & Aerospace": [
        "defence-platforms-ordnance", "defence-electronics-drones-new-age", "aerospace-space-components",
    ],
    "Transport & Logistics": [
        "shipbuilding-dredging-shipping", "ports-terminals", "logistics-express-cold-chain", "railways",
        "airlines-airports-travel-services",
    ],
    "Hospitality & Leisure": [
        "hotels-resorts", "amusement-gaming-leisure", "qsr-restaurants",
    ],
    "FMCG & Agri": [
        "packaged-foods-snacks", "dairy", "poultry-animal-feed-aqua", "tea-coffee-plantations",
        "rice-spices-agri-processing", "seeds-agrochemicals", "fertilizers", "sugar-ethanol",
        "breweries-distilleries", "tobacco", "cosmetics-personal-care",
    ],
    "Building Materials & Construction": [
        "paints-coatings", "adhesives-construction-chemicals", "plywood-mdf-laminates",
        "tiles-sanitaryware-bath", "glass-glassware", "cement-cement-products",
        "building-materials-fittings", "pvc-polymer-pipes", "granite-stone-quartz",
        "road-highway-epc", "urban-building-industrial-epc",
    ],
    "Real Estate": [
        "real-estate-residential-commercial", "warehousing-industrial-parks", "co-working-flex-workspace",
    ],
    "Metals & Packaging": [
        "steel-pipes-tubes", "stainless-steel-special-alloys", "ferroalloys-minerals",
        "non-ferrous-metal-recycling", "packaging-flexible-rigid-cartons", "paper-paperboard",
        "printing-labels",
    ],
    "Energy & Utilities": [
        "water-environment-waste", "solar-cells-modules-epc", "wind-green-energy",
        "power-utilities-trading", "city-gas-gas-transmission", "oil-gas-services-equipment",
        "lubricants-specialty-oils",
    ],
    "Auto & Ancillaries": [
        "tyres-rubber", "auto-ancillary-driveline-systems", "auto-wheels-fasteners",
        "ev-batteries-charging", "auto-retail-dealerships",
    ],
    "Textiles & Apparel": [
        "textiles-spinning-yarn", "textiles-home-technical", "apparel-brands-retail", "footwear-leather",
        "jewellery-gems",
    ],
    "Healthcare & Pharma": [
        "hospitals", "diagnostics-labs", "pharmacy-retail-distribution", "cdmo-cro-crams",
        "api-bulk-drugs", "medical-devices-labware",
    ],
    "Chemicals": [
        "specialty-chemicals-fluorine-performance", "dyes-pigments-intermediates",
        "petrochemicals-polymers", "carbon-black-graphite", "industrial-gases-cryogenics",
        "flavours-fragrances-enzymes",
    ],
    "Media & Services": [
        "education-edtech", "media-broadcast-print-radio", "film-music-content",
        "advertising-marketing-services", "staffing-facility-security-services",
    ],
}

THEME_TO_SECTOR: dict[str, str] = {slug: sec for sec, slugs in SECTORS.items() for slug in slugs}
