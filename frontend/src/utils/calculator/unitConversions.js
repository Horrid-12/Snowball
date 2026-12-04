/**
 * Unit conversion registry. Every linear category stores the number of base
 * units in one unit of that measure, so conversion is a single multiply/divide.
 * Temperature is the exception and uses explicit toBase/fromBase formulas.
 */

const linear = (id, label, symbol, factor) => ({ id, label, symbol, factor });
const temperature = (id, label, symbol, toBase, fromBase) => ({ id, label, symbol, toBase, fromBase });

export const CONVERSION_CATEGORIES = [
    {
        id: 'length',
        label: 'Length',
        base: 'metre',
        units: [
            linear('m', 'Metre', 'm', 1),
            linear('km', 'Kilometre', 'km', 1000),
            linear('cm', 'Centimetre', 'cm', 0.01),
            linear('mm', 'Millimetre', 'mm', 0.001),
            linear('um', 'Micrometre', 'µm', 1e-6),
            linear('nm', 'Nanometre', 'nm', 1e-9),
            linear('mi', 'Mile', 'mi', 1609.344),
            linear('yd', 'Yard', 'yd', 0.9144),
            linear('ft', 'Foot', 'ft', 0.3048),
            linear('in', 'Inch', 'in', 0.0254),
            linear('nmi', 'Nautical mile', 'nmi', 1852)
        ]
    },
    {
        id: 'mass',
        label: 'Mass & weight',
        base: 'kilogram',
        units: [
            linear('kg', 'Kilogram', 'kg', 1),
            linear('g', 'Gram', 'g', 0.001),
            linear('mg', 'Milligram', 'mg', 1e-6),
            linear('ug', 'Microgram', 'µg', 1e-9),
            linear('t', 'Tonne', 't', 1000),
            linear('lb', 'Pound', 'lb', 0.45359237),
            linear('oz', 'Ounce', 'oz', 0.028349523125),
            linear('st', 'Stone', 'st', 6.35029318)
        ]
    },
    {
        id: 'temperature',
        label: 'Temperature',
        base: 'celsius',
        units: [
            temperature(
                'c',
                'Celsius',
                '°C',
                (value) => value,
                (value) => value
            ),
            temperature(
                'f',
                'Fahrenheit',
                '°F',
                (value) => ((value - 32) * 5) / 9,
                (value) => (value * 9) / 5 + 32
            ),
            temperature(
                'k',
                'Kelvin',
                'K',
                (value) => value - 273.15,
                (value) => value + 273.15
            ),
            temperature(
                'r',
                'Rankine',
                '°R',
                (value) => (value * 5) / 9 - 273.15,
                (value) => ((value + 273.15) * 9) / 5
            )
        ]
    },
    {
        id: 'area',
        label: 'Area',
        base: 'square metre',
        units: [
            linear('m2', 'Square metre', 'm²', 1),
            linear('km2', 'Square kilometre', 'km²', 1e6),
            linear('cm2', 'Square centimetre', 'cm²', 1e-4),
            linear('mm2', 'Square millimetre', 'mm²', 1e-6),
            linear('ha', 'Hectare', 'ha', 10000),
            linear('acre', 'Acre', 'acre', 4046.8564224),
            linear('ft2', 'Square foot', 'ft²', 0.09290304),
            linear('in2', 'Square inch', 'in²', 0.00064516),
            linear('yd2', 'Square yard', 'yd²', 0.83612736),
            linear('mi2', 'Square mile', 'mi²', 2589988.110336)
        ]
    },
    {
        id: 'volume',
        label: 'Volume',
        base: 'litre',
        units: [
            linear('l', 'Litre', 'L', 1),
            linear('ml', 'Millilitre', 'mL', 0.001),
            linear('m3', 'Cubic metre', 'm³', 1000),
            linear('cm3', 'Cubic centimetre', 'cm³', 0.001),
            linear('gal', 'US gallon', 'gal', 3.785411784),
            linear('qt', 'US quart', 'qt', 0.946352946),
            linear('pt', 'US pint', 'pt', 0.473176473),
            linear('cup', 'US cup', 'cup', 0.2365882365),
            linear('floz', 'US fluid ounce', 'fl oz', 0.0295735295625),
            linear('tbsp', 'US tablespoon', 'tbsp', 0.01478676478125),
            linear('tsp', 'US teaspoon', 'tsp', 0.00492892159375)
        ]
    },
    {
        id: 'time',
        label: 'Time',
        base: 'second',
        units: [
            linear('s', 'Second', 's', 1),
            linear('ms', 'Millisecond', 'ms', 0.001),
            linear('min', 'Minute', 'min', 60),
            linear('h', 'Hour', 'h', 3600),
            linear('day', 'Day', 'd', 86400),
            linear('week', 'Week', 'wk', 604800),
            linear('year', 'Year (365.25 d)', 'yr', 31557600)
        ]
    },
    {
        id: 'speed',
        label: 'Speed',
        base: 'metre per second',
        units: [
            linear('mps', 'Metre/second', 'm/s', 1),
            linear('kmh', 'Kilometre/hour', 'km/h', 1 / 3.6),
            linear('mph', 'Mile/hour', 'mph', 0.44704),
            linear('knot', 'Knot', 'kn', 0.5144444444444445),
            linear('fts', 'Foot/second', 'ft/s', 0.3048)
        ]
    },
    {
        id: 'pressure',
        label: 'Pressure',
        base: 'pascal',
        units: [
            linear('pa', 'Pascal', 'Pa', 1),
            linear('kpa', 'Kilopascal', 'kPa', 1000),
            linear('mpa', 'Megapascal', 'MPa', 1e6),
            linear('bar', 'Bar', 'bar', 100000),
            linear('atm', 'Atmosphere', 'atm', 101325),
            linear('psi', 'Pound/square inch', 'psi', 6894.757293168),
            linear('mmhg', 'Millimetre of mercury', 'mmHg', 133.322387415),
            linear('torr', 'Torr', 'Torr', 133.32236842105263)
        ]
    },
    {
        id: 'energy',
        label: 'Energy',
        base: 'joule',
        units: [
            linear('j', 'Joule', 'J', 1),
            linear('kj', 'Kilojoule', 'kJ', 1000),
            linear('cal', 'Calorie', 'cal', 4.184),
            linear('kcal', 'Kilocalorie', 'kcal', 4184),
            linear('wh', 'Watt-hour', 'Wh', 3600),
            linear('kwh', 'Kilowatt-hour', 'kWh', 3.6e6),
            linear('ev', 'Electronvolt', 'eV', 1.602176634e-19),
            linear('btu', 'British thermal unit', 'BTU', 1055.05585262)
        ]
    },
    {
        id: 'power',
        label: 'Power',
        base: 'watt',
        units: [
            linear('w', 'Watt', 'W', 1),
            linear('kw', 'Kilowatt', 'kW', 1000),
            linear('mw', 'Megawatt', 'MW', 1e6),
            linear('hp', 'Mechanical horsepower', 'hp', 745.6998715822702),
            linear('btuh', 'BTU/hour', 'BTU/h', 0.2930710701722222)
        ]
    },
    {
        id: 'force',
        label: 'Force',
        base: 'newton',
        units: [
            linear('n', 'Newton', 'N', 1),
            linear('kn', 'Kilonewton', 'kN', 1000),
            linear('lbf', 'Pound-force', 'lbf', 4.4482216152605),
            linear('kgf', 'Kilogram-force', 'kgf', 9.80665),
            linear('dyn', 'Dyne', 'dyn', 1e-5)
        ]
    },
    {
        id: 'density',
        label: 'Density',
        base: 'kilogram per cubic metre',
        units: [
            linear('kgm3', 'Kilogram/m³', 'kg/m³', 1),
            linear('gcm3', 'Gram/cm³', 'g/cm³', 1000),
            linear('gml', 'Gram/millilitre', 'g/mL', 1000),
            linear('lbft3', 'Pound/foot³', 'lb/ft³', 16.01846337396014),
            linear('lbin3', 'Pound/inch³', 'lb/in³', 27679.904710203125)
        ]
    },
    {
        id: 'data',
        label: 'Data storage',
        base: 'byte',
        units: [
            linear('bit', 'Bit', 'bit', 0.125),
            linear('b', 'Byte', 'B', 1),
            linear('kb', 'Kilobyte (10³)', 'KB', 1000),
            linear('mb', 'Megabyte (10⁶)', 'MB', 1e6),
            linear('gb', 'Gigabyte (10⁹)', 'GB', 1e9),
            linear('tb', 'Terabyte (10¹²)', 'TB', 1e12),
            linear('pb', 'Petabyte (10¹⁵)', 'PB', 1e15),
            linear('kib', 'Kibibyte (2¹⁰)', 'KiB', 1024),
            linear('mib', 'Mebibyte (2²⁰)', 'MiB', 1024 ** 2),
            linear('gib', 'Gibibyte (2³⁰)', 'GiB', 1024 ** 3),
            linear('tib', 'Tebibyte (2⁴⁰)', 'TiB', 1024 ** 4)
        ]
    },
    {
        id: 'angle',
        label: 'Angle',
        base: 'radian',
        units: [
            linear('deg', 'Degree', '°', Math.PI / 180),
            linear('rad', 'Radian', 'rad', 1),
            linear('grad', 'Gradian', 'grad', Math.PI / 200),
            linear('turn', 'Turn', 'turn', Math.PI * 2),
            linear('arcmin', 'Arcminute', '′', Math.PI / 10800),
            linear('arcsec', 'Arcsecond', '″', Math.PI / 648000)
        ]
    }
];

export const getCategory = (categoryId) =>
    CONVERSION_CATEGORIES.find((category) => category.id === categoryId) || CONVERSION_CATEGORIES[0];

export const getUnit = (category, unitId) => category.units.find((unit) => unit.id === unitId) || category.units[0];

export const convertValue = (categoryId, fromId, toId, value) => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new Error('Enter a finite number to convert.');
    }

    const category = getCategory(categoryId);
    const from = getUnit(category, fromId);
    const to = getUnit(category, toId);

    if (category.id === 'temperature') {
        return to.fromBase(from.toBase(value));
    }

    return (value * from.factor) / to.factor;
};

/** One unit of `from` expressed in `to`, used for the "1 m = 3.28 ft" hint. */
export const unitRatio = (categoryId, fromId, toId) => convertValue(categoryId, fromId, toId, 1);

export const describeTemperature = (categoryId, fromId, toId) => {
    if (categoryId !== 'temperature') return null;
    const pairs = {
        'c-f': '°F = °C × 9/5 + 32',
        'f-c': '°C = (°F − 32) × 5/9',
        'c-k': 'K = °C + 273.15',
        'k-c': '°C = K − 273.15',
        'f-k': 'K = (°F − 32) × 5/9 + 273.15',
        'k-f': '°F = (K − 273.15) × 9/5 + 32',
        'r-k': 'K = °R × 5/9',
        'k-r': '°R = K × 9/5'
    };
    return pairs[`${fromId}-${toId}`] || null;
};
