/* BuildBio vehicle makes (founder design 2026-12-27).
   One list for every page that asks for a make: the no-account builder
   (start.html) and Add Vehicle (vehicle/new.html). Static, so the builder
   needs no network. Also loadable in Node for the unit test (module.exports).

   The make menu reads, top to bottom:
     1. Current makes         sold new in the United States today, A to Z
     2. Closed brands         no longer built, A to Z
     3. International brands  built today, not sold new in the United States, A to Z
     4. Other                 the member types a make

   A typed make is checked against the whole list (names, common nicknames,
   near misspellings). When it is already listed, the member is asked to
   switch to the listed make, so one brand is never stored under two
   spellings. To move a brand between groups or add one, edit the three
   arrays below and nothing else. */
(function (root) {
  'use strict';

  var OTHER = '__other__';     // make menu: "Other, type it in"
  var MANUAL = '__manual__';   // model menu: "Not listed, type it in"
  var MAKE_MAX = 40, MODEL_MAX = 60;
  var MIN_YEAR = 1900;

  var CURRENT = [
    'Acura', 'Alfa Romeo', 'AM General', 'Aston Martin', 'Audi', 'Backdraft', 'Bentley', 'BMW', 'Bugatti', 'Buick',
    'Cadillac', 'Chevrolet', 'Chrysler', 'Czinger', 'Dodge', 'Factory Five', 'Ferrari', 'Fiat', 'Ford', 'Genesis',
    'GMC', 'Hennessey', 'Honda', 'Hyundai', 'Ineos', 'Infiniti', 'Jaguar', 'Jeep', 'Karma', 'Kia', 'Koenigsegg',
    'Lamborghini', 'Land Rover', 'Lexus', 'Lincoln', 'Lotus', 'Lucid', 'Maserati', 'Maybach', 'Mazda', 'McLaren',
    'Mercedes-Benz', 'Meyers Manx', 'Mini', 'Mitsubishi', 'Nissan', 'Pagani', 'Panoz', 'Pininfarina', 'Polestar',
    'Porsche', 'Ram', 'Rimac', 'Rivian', 'Rolls-Royce', 'RUF', 'Saleen', 'Shelby', 'SSC', 'Subaru', 'Tesla',
    'Toyota', 'VinFast', 'Volkswagen', 'Volvo'
  ];
  var CLOSED = [
    'AMC', 'Austin-Healey', 'Avanti', 'Bertone', 'Canoo', 'Checker', 'Daewoo', 'Datsun', 'DeLorean', 'DeSoto',
    'Eagle', 'Edsel', 'Fisker', 'Geo', 'Holden', 'Hudson', 'Hummer', 'International Harvester', 'Kaiser',
    'Lordstown', 'Mercury', 'Merkur', 'Mosler', 'Nash', 'Oldsmobile', 'Packard', 'Plymouth', 'Pontiac', 'Rambler',
    'Rover', 'Saab', 'Saturn', 'Scion', 'Spyker', 'Sterling', 'Studebaker', 'Sunbeam', 'Triumph', 'Willys', 'Yugo'
  ];
  var INTERNATIONAL = [
    'Alpine', 'BYD', 'Caterham', 'Citroen', 'Cupra', 'Dacia', 'Daihatsu', 'Geely', 'Great Wall', 'Isuzu', 'Lada',
    'Lancia', 'Mahindra', 'MG', 'Morgan', 'NIO', 'Opel', 'Peugeot', 'Proton', 'Renault', 'SEAT', 'Skoda', 'Smart',
    'SsangYong', 'Suzuki', 'Tata', 'Vauxhall', 'XPeng', 'Zeekr'
  ];
  var GROUPS = [
    { key: 'current', label: 'Current makes', makes: CURRENT },
    { key: 'closed', label: 'Closed brands', makes: CLOSED },
    { key: 'international', label: 'International brands', makes: INTERNATIONAL }
  ];

  /* Other names people type for a listed make. Keys are normalized (see norm):
     lower case, letters and digits only. A match here counts as "already on
     the list", the same as typing the listed name. */
  var ALIASES = {
    alfa: 'Alfa Romeo',
    americanmotors: 'AMC', americanmotorscorporation: 'AMC',
    aston: 'Aston Martin',
    austinhealy: 'Austin-Healey', healey: 'Austin-Healey',
    automobilipininfarina: 'Pininfarina',
    beemer: 'BMW', bimmer: 'BMW', bayerischemotorenwerke: 'BMW',
    chevy: 'Chevrolet', chev: 'Chevrolet', chevie: 'Chevrolet',
    delorian: 'DeLorean', dmc: 'DeLorean',
    factoryfiveracing: 'Factory Five', ffr: 'Factory Five',
    gmctruck: 'GMC', gmctrucks: 'GMC',
    greatwallmotors: 'Great Wall', gwm: 'Great Wall',
    hennesseyperformance: 'Hennessey',
    ih: 'International Harvester', ihc: 'International Harvester', international: 'International Harvester',
    ineosgrenadier: 'Ineos',
    infinity: 'Infiniti',
    jag: 'Jaguar',
    kgm: 'SsangYong',
    lambo: 'Lamborghini',
    rangerover: 'Land Rover',
    lucidmotors: 'Lucid',
    mercedes: 'Mercedes-Benz', benz: 'Mercedes-Benz', mercedesamg: 'Mercedes-Benz', amg: 'Mercedes-Benz',
    mercedesmaybach: 'Maybach',
    minicooper: 'Mini',
    mitsu: 'Mitsubishi',
    olds: 'Oldsmobile',
    rolls: 'Rolls-Royce',
    shelbyamerican: 'Shelby',
    sscnorthamerica: 'SSC', shelbysupercars: 'SSC',
    subie: 'Subaru',
    teslamotors: 'Tesla',
    vw: 'Volkswagen', volkswagon: 'Volkswagen', volks: 'Volkswagen',
    yota: 'Toyota'
  };

  /* Where the parts catalog (vehicle_catalog.make, UPPER CASE) spells a make
     differently from the menu. Everything else is the menu name upper-cased. */
  var CATALOG_KEYS = { 'AMC': 'AMERICAN MOTORS', 'SSC': 'SSC NORTH AMERICA' };

  /* Models offered without a network call. Every model menu also ends with
     "Not listed, type it in", so a missing model never blocks a build. */
  var MODELS = {
    'Acura': ['CL', 'ILX', 'Integra', 'Legend', 'MDX', 'NSX', 'RDX', 'RL', 'RLX', 'RSX', 'SLX', 'TL', 'TLX', 'TSX', 'Vigor', 'ZDX'],
    'Alfa Romeo': ['164', '4C', 'Giulia', 'GTV-6', 'Milano', 'Spider', 'Stelvio', 'Tonale'],
    'AM General': ['HMMWV', 'Hummer H1'],
    'AMC': ['AMX', 'Concord', 'Eagle', 'Gremlin', 'Hornet', 'Javelin', 'Pacer', 'Spirit'],
    'Aston Martin': ['DB11', 'DB12', 'DB7', 'DB9', 'DBS', 'DBX', 'Rapide', 'Vanquish', 'Vantage', 'Virage'],
    'Audi': ['A3', 'A4', 'A5', 'A6', 'A7', 'A8', 'Allroad', 'Q3', 'Q4 e-tron', 'Q5', 'Q7', 'Q8', 'R8', 'RS3', 'RS4', 'RS5', 'RS6', 'RS7', 'RS Q8', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8', 'SQ5', 'SQ7', 'SQ8', 'TT', 'TT RS', 'TTS', 'e-tron', 'e-tron GT'],
    'Austin-Healey': ['100', '3000', 'Sprite'],
    'Bentley': ['Arnage', 'Azure', 'Bentayga', 'Continental GT', 'Flying Spur', 'Mulsanne'],
    'BMW': ['1 Series', '2 Series', '3 Series', '4 Series', '5 Series', '6 Series', '7 Series', '8 Series', 'M2', 'M3', 'M4', 'M5', 'M6', 'M8', 'X1', 'X2', 'X3', 'X3 M', 'X4', 'X4 M', 'X5', 'X5 M', 'X6', 'X6 M', 'X7', 'XM', 'Z3', 'Z4', 'Z8', 'i4', 'i5', 'i7', 'i8', 'iX'],
    'Bugatti': ['Chiron', 'Divo', 'EB110', 'Veyron'],
    'Buick': ['Century', 'Enclave', 'Encore', 'Encore GX', 'Envision', 'Grand National', 'LaCrosse', 'LeSabre', 'Lucerne', 'Park Avenue', 'Regal', 'Rendezvous', 'Riviera', 'Roadmaster', 'Skylark', 'Verano'],
    'Cadillac': ['ATS', 'CT4', 'CT5', 'CT6', 'CTS', 'CTS-V', 'DeVille', 'DTS', 'Eldorado', 'Escalade', 'Fleetwood', 'Lyriq', 'Seville', 'SRX', 'STS', 'XLR', 'XT4', 'XT5', 'XT6'],
    'Checker': ['Marathon'],
    'Chevrolet': ['Avalanche', 'Blazer', 'Bolt EV', 'C/K', 'C10', 'Camaro', 'Caprice', 'Cavalier', 'Chevelle', 'Cobalt', 'Colorado', 'Corvette', 'Cruze', 'El Camino', 'Equinox', 'HHR', 'Impala', 'Lumina', 'Malibu', 'Monte Carlo', 'Nova', 'S-10', 'SS', 'SSR', 'Silverado', 'Sonic', 'Spark', 'Suburban', 'Tahoe', 'TrailBlazer', 'Traverse', 'Trax', 'Volt'],
    'Chrysler': ['200', '300', '300M', 'Crossfire', 'LeBaron', 'New Yorker', 'Pacifica', 'PT Cruiser', 'Sebring', 'Town & Country', 'Voyager'],
    'Daewoo': ['Lanos', 'Leganza', 'Nubira'],
    'Daihatsu': ['Charade', 'Copen', 'Hijet', 'Mira', 'Rocky'],
    'Datsun': ['240Z', '260Z', '280Z', '280ZX', '510', '620', '720', 'B210', 'Roadster'],
    'DeLorean': ['DMC-12'],
    'Dodge': ['Avenger', 'Caliber', 'Challenger', 'Charger', 'Dakota', 'Dart', 'Daytona', 'Durango', 'Grand Caravan', 'Hornet', 'Intrepid', 'Journey', 'Magnum', 'Neon', 'Nitro', 'Shadow', 'Stealth', 'Stratus', 'Viper'],
    'Eagle': ['Summit', 'Talon', 'Vision'],
    'Ferrari': ['296 GTB', '308', '328', '348', '360', '456', '458', '488', '512', '550', '575M', '599', '812', 'California', 'F12', 'F355', 'F40', 'F430', 'F50', 'F8', 'FF', 'GTC4Lusso', 'LaFerrari', 'Portofino', 'Purosangue', 'Roma', 'SF90', 'Testarossa'],
    'Fiat': ['124 Spider', '500', '500L', '500X'],
    'Fisker': ['Karma', 'Ocean'],
    'Ford': ['Bronco', 'Bronco II', 'Bronco Sport', 'C-Max', 'Contour', 'Crown Victoria', 'EcoSport', 'Edge', 'Escape', 'Escort', 'Excursion', 'Expedition', 'Explorer', 'Explorer Sport Trac', 'F-150', 'F-150 Lightning', 'F-250', 'F-350', 'Festiva', 'Fiesta', 'Five Hundred', 'Flex', 'Focus', 'Fusion', 'GT', 'Maverick', 'Mustang', 'Mustang Mach-E', 'Probe', 'Ranger', 'Taurus', 'Thunderbird', 'Transit', 'Windstar'],
    'Genesis': ['G70', 'G80', 'G90', 'GV60', 'GV70', 'GV80'],
    'Geo': ['Metro', 'Prizm', 'Storm', 'Tracker'],
    'GMC': ['Acadia', 'Canyon', 'Envoy', 'Hummer EV', 'Jimmy', 'Safari', 'Sierra', 'Sonoma', 'Syclone', 'Terrain', 'Typhoon', 'Yukon'],
    'Hennessey': ['VelociRaptor', 'Venom F5', 'Venom GT'],
    'Holden': ['Commodore', 'Monaro', 'Ute'],
    'Honda': ['Accord', 'CR-V', 'CR-Z', 'CRX', 'Civic', 'Crosstour', 'Del Sol', 'Element', 'Fit', 'HR-V', 'Insight', 'Odyssey', 'Passport', 'Pilot', 'Prelude', 'Prologue', 'Ridgeline', 'S2000'],
    'Hummer': ['H1', 'H2', 'H3', 'H3T'],
    'Hyundai': ['Accent', 'Azera', 'Elantra', 'Equus', 'Genesis Coupe', 'Ioniq 5', 'Ioniq 6', 'Kona', 'Palisade', 'Santa Cruz', 'Santa Fe', 'Sonata', 'Tiburon', 'Tucson', 'Veloster', 'Venue', 'Veracruz'],
    'Ineos': ['Grenadier', 'Quartermaster'],
    'Infiniti': ['EX35', 'FX35', 'FX45', 'FX50', 'G20', 'G35', 'G37', 'I30', 'I35', 'J30', 'M35', 'M37', 'M45', 'M56', 'Q45', 'Q50', 'Q60', 'Q70', 'QX4', 'QX30', 'QX50', 'QX55', 'QX56', 'QX60', 'QX70', 'QX80'],
    'International Harvester': ['Pickup', 'Scout', 'Scout II', 'Travelall'],
    'Isuzu': ['Amigo', 'Ascender', 'Axiom', 'Hombre', 'Impulse', 'Pickup', 'Rodeo', 'Rodeo Sport', 'Trooper', 'VehiCROSS'],
    'Jaguar': ['E-Pace', 'F-Pace', 'F-Type', 'I-Pace', 'S-Type', 'X-Type', 'XE', 'XF', 'XJ', 'XJR', 'XJS', 'XK', 'XKR'],
    'Jeep': ['CJ', 'Cherokee', 'Comanche', 'Commander', 'Compass', 'Gladiator', 'Grand Cherokee', 'Grand Wagoneer', 'Liberty', 'Patriot', 'Renegade', 'Wagoneer', 'Wrangler'],
    'Karma': ['GS-6', 'Revero'],
    'Kia': ['Carnival', 'EV6', 'EV9', 'Forte', 'K5', 'K900', 'Niro', 'Optima', 'Rio', 'Sedona', 'Seltos', 'Sorento', 'Soul', 'Sportage', 'Stinger', 'Telluride'],
    'Koenigsegg': ['Agera', 'CCX', 'Gemera', 'Jesko', 'Regera'],
    'Lamborghini': ['Aventador', 'Countach', 'Diablo', 'Gallardo', 'Huracan', 'Murcielago', 'Revuelto', 'Urus'],
    'Land Rover': ['Defender', 'Discovery', 'Discovery Sport', 'Freelander', 'LR2', 'LR3', 'LR4', 'Range Rover', 'Range Rover Evoque', 'Range Rover Sport', 'Range Rover Velar'],
    'Lexus': ['CT', 'ES', 'GS', 'GX', 'IS', 'LC', 'LFA', 'LS', 'LX', 'NX', 'RC', 'RC F', 'RX', 'RZ', 'SC', 'TX', 'UX'],
    'Lincoln': ['Aviator', 'Continental', 'Corsair', 'LS', 'MKC', 'MKS', 'MKT', 'MKX', 'MKZ', 'Mark LT', 'Mark VIII', 'Nautilus', 'Navigator', 'Town Car', 'Zephyr'],
    'Lotus': ['Elan', 'Eletre', 'Elise', 'Emira', 'Esprit', 'Europa', 'Evora', 'Exige'],
    'Lucid': ['Air', 'Gravity'],
    'Maserati': ['Coupe', 'Ghibli', 'GranTurismo', 'Grecale', 'Levante', 'MC20', 'Quattroporte', 'Spyder'],
    'Maybach': ['57', '62', 'GLS', 'S-Class'],
    'Mazda': ['B-Series', 'CX-3', 'CX-30', 'CX-5', 'CX-50', 'CX-7', 'CX-9', 'CX-70', 'CX-90', 'MX-5 Miata', 'MX-6', 'MX-30', 'Mazda2', 'Mazda3', 'Mazda5', 'Mazda6', 'Mazdaspeed3', 'Mazdaspeed6', 'Millenia', 'Protege', 'RX-7', 'RX-8', 'Tribute'],
    'McLaren': ['540C', '570GT', '570S', '600LT', '650S', '675LT', '720S', '750S', '765LT', 'Artura', 'GT', 'MP4-12C', 'P1', 'Senna'],
    'Mercedes-Benz': ['190E', 'A-Class', 'AMG GT', 'B-Class', 'C-Class', 'CL-Class', 'CLA', 'CLK', 'CLS', 'E-Class', 'EQB', 'EQE', 'EQS', 'G-Class', 'GL-Class', 'GLA', 'GLB', 'GLC', 'GLE', 'GLK', 'GLS', 'ML-Class', 'R-Class', 'S-Class', 'SL-Class', 'SLC', 'SLK', 'SLS AMG', 'Sprinter'],
    'Mercury': ['Capri', 'Comet', 'Cougar', 'Cyclone', 'Grand Marquis', 'Marauder', 'Mariner', 'Milan', 'Montego', 'Mountaineer', 'Mystique', 'Sable', 'Tracer', 'Villager'],
    'Merkur': ['Scorpio', 'XR4Ti'],
    'MG': ['MGA', 'MGB', 'MGB GT', 'Midget', 'TD', 'TF'],
    'Mini': ['Clubman', 'Convertible', 'Cooper', 'Countryman', 'Coupe', 'Paceman', 'Roadster'],
    'Mitsubishi': ['3000GT', 'Eclipse', 'Eclipse Cross', 'Endeavor', 'Evolution', 'Galant', 'Lancer', 'Mirage', 'Montero', 'Montero Sport', 'Outlander', 'Outlander Sport', 'Raider'],
    'Nissan': ['200SX', '240SX', '280ZX', '300ZX', '350Z', '370Z', 'Altima', 'Armada', 'Ariya', 'Cube', 'Frontier', 'GT-R', 'Hardbody', 'Juke', 'Kicks', 'Leaf', 'Maxima', 'Murano', 'Pathfinder', 'Quest', 'Rogue', 'Rogue Sport', 'Sentra', 'Titan', 'Versa', 'Xterra', 'Z'],
    'Oldsmobile': ['442', '88', 'Achieva', 'Alero', 'Aurora', 'Bravada', 'Cutlass', 'Cutlass Supreme', 'Delta 88', 'Intrigue', 'Ninety-Eight', 'Silhouette', 'Toronado'],
    'Pagani': ['Huayra', 'Utopia', 'Zonda'],
    'Plymouth': ['Barracuda', 'Belvedere', 'Breeze', 'Duster', 'Fury', 'GTX', 'Laser', 'Neon', 'Prowler', 'Road Runner', 'Satellite', 'Valiant', 'Voyager'],
    'Polestar': ['Polestar 1', 'Polestar 2', 'Polestar 3', 'Polestar 4'],
    'Pontiac': ['Aztek', 'Bonneville', 'Fiero', 'Firebird', 'G6', 'G8', 'Grand Am', 'Grand Prix', 'GTO', 'Solstice', 'Sunfire', 'Trans Am', 'Vibe'],
    'Porsche': ['718 Boxster', '718 Cayman', '911', '914', '924', '928', '944', '968', 'Boxster', 'Cayenne', 'Cayman', 'Macan', 'Panamera', 'Taycan'],
    'Ram': ['1500', '1500 TRX', '2500', '3500', 'Dakota', 'ProMaster'],
    'Rimac': ['Nevera'],
    'Rivian': ['R1S', 'R1T', 'R2', 'R3'],
    'Rolls-Royce': ['Cullinan', 'Dawn', 'Ghost', 'Phantom', 'Silver Shadow', 'Silver Spirit', 'Spectre', 'Wraith'],
    'Saab': ['9-2X', '9-3', '9-5', '9-7X', '900', '9000'],
    'Saleen': ['S1', 'S281', 'S302', 'S7'],
    'Saturn': ['Astra', 'Aura', 'Ion', 'L-Series', 'Outlook', 'S-Series', 'Sky', 'Vue'],
    'Scion': ['FR-S', 'iA', 'iM', 'iQ', 'tC', 'xA', 'xB', 'xD'],
    'Shelby': ['Cobra', 'GT350', 'GT500', 'Series 1'],
    'Smart': ['Fortwo'],
    'Sterling': ['825', '827'],
    'Studebaker': ['Champion', 'Commander', 'Hawk', 'Lark'],
    'Subaru': ['Ascent', 'Baja', 'Brat', 'BRZ', 'Crosstrek', 'Forester', 'Impreza', 'Legacy', 'Outback', 'Solterra', 'SVX', 'Tribeca', 'WRX', 'WRX STI'],
    'Suzuki': ['Aerio', 'Equator', 'Grand Vitara', 'Kizashi', 'Samurai', 'Sidekick', 'Swift', 'SX4', 'Vitara', 'XL-7'],
    'Tesla': ['Cybertruck', 'Model 3', 'Model S', 'Model X', 'Model Y', 'Roadster', 'Semi'],
    'Toyota': ['4Runner', '86', 'Avalon', 'bZ4X', 'C-HR', 'Camry', 'Celica', 'Corolla', 'Corolla Cross', 'Crown', 'Echo', 'FJ Cruiser', 'GR Corolla', 'GR Supra', 'GR86', 'Highlander', 'Land Cruiser', 'Matrix', 'MR2', 'Paseo', 'Prius', 'RAV4', 'Sequoia', 'Sienna', 'Solara', 'Supra', 'Tacoma', 'Tercel', 'Tundra', 'Venza', 'Yaris'],
    'Triumph': ['GT6', 'Spitfire', 'Stag', 'TR3', 'TR4', 'TR6', 'TR7', 'TR8'],
    'VinFast': ['VF 8', 'VF 9'],
    'Volkswagen': ['Arteon', 'Atlas', 'Atlas Cross Sport', 'Beetle', 'CC', 'Corrado', 'Eos', 'Golf', 'Golf R', 'GTI', 'ID.4', 'ID.Buzz', 'Jetta', 'New Beetle', 'Passat', 'Phaeton', 'R32', 'Rabbit', 'Scirocco', 'Taos', 'Tiguan', 'Touareg'],
    'Volvo': ['240', '740', '850', '940', '960', 'C30', 'C40', 'C70', 'EX30', 'EX90', 'S40', 'S60', 'S70', 'S80', 'S90', 'V50', 'V60', 'V70', 'V90', 'XC40', 'XC60', 'XC70', 'XC90'],
    'Willys': ['Americar', 'CJ', 'Coupe', 'Jeepster', 'Wagon'],
    'Yugo': ['GV']
  };

  /* ---------- pure helpers (no DOM) ---------- */

  /* Lower case, accents dropped, letters and digits only: "Mercedes-Benz",
     "mercedes benz" and "MERCEDES  BENZ" all become "mercedesbenz". */
  function norm(s) {
    var t = String(s == null ? '' : s).toLowerCase();
    if (t.normalize) t = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return t.replace(/[^a-z0-9]+/g, '');
  }

  /* Tidy what the member typed: one space between words, no edge spaces,
     capped. Spelling and capitals stay as typed. */
  function clean(s, max) {
    return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max || MAKE_MAX);
  }

  var BY_NORM = {};     // normalized listed name -> listed name
  var GROUP_OF = {};    // listed name -> group key
  GROUPS.forEach(function (g) {
    g.makes.forEach(function (m) { BY_NORM[norm(m)] = m; GROUP_OF[m] = g.key; });
  });

  function all() {
    var out = [];
    GROUPS.forEach(function (g) { g.makes.forEach(function (m) { out.push({ name: m, group: g.key }); }); });
    return out;
  }

  /* The listed make a string names exactly (any case, spacing or punctuation,
     or a known nickname). null when it is not on the list. */
  function find(s) {
    var n = norm(s);
    if (!n) return null;
    return BY_NORM[n] || (Object.prototype.hasOwnProperty.call(ALIASES, n) ? ALIASES[n] : null);
  }

  /* Edit distance where a swap of two neighbouring letters counts as one
     slip ("Hyundia"), like a missing, extra or wrong letter. */
  function distance(a, b) {
    var al = a.length, bl = b.length, i, j;
    if (!al) return bl;
    if (!bl) return al;
    var d = [];
    for (i = 0; i <= al; i++) { d[i] = [i]; }
    for (j = 1; j <= bl; j++) { d[0][j] = j; }
    for (i = 1; i <= al; i++) {
      for (j = 1; j <= bl; j++) {
        var cost = a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1;
        d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
        if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) {
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
        }
      }
    }
    return d[al][bl];
  }

  /* Check a typed make against the list.
       { kind: 'empty' }                         nothing typed
       { kind: 'exact', make }                   already on the list (name or nickname)
       { kind: 'near',  make }                   probably a listed make: a misspelling,
                                                 or the make followed by more words
       { kind: 'none',  typed }                  not on the list; typed is the tidy text */
  function check(text) {
    var typed = clean(text);
    var n = norm(typed);
    if (!n) return { kind: 'empty', typed: '' };
    var hit = find(typed);
    if (hit) return { kind: 'exact', make: hit, typed: typed };

    // "Toyota Tacoma", "ford f150": the make with the model typed after it.
    var words = typed.split(' ');
    for (var w = Math.min(words.length - 1, 3); w >= 1; w--) {
      var lead = find(words.slice(0, w).join(' '));
      if (lead) return { kind: 'near', make: lead, typed: typed };
    }

    // One slip for short names, two for long ones. Names under four letters
    // are never guessed at: "Kia" and "Mia" are different words.
    var best = null, bestD = 99;
    function consider(key, make) {
      if (n.length < 4 || key.length < 4) return;
      var allow = Math.min(n.length, key.length) >= 7 ? 2 : 1;
      if (Math.abs(n.length - key.length) > allow) return;
      var dd = distance(n, key);
      if (dd <= allow && dd < bestD) { bestD = dd; best = make; }
    }
    Object.keys(BY_NORM).forEach(function (k) { consider(k, BY_NORM[k]); });
    Object.keys(ALIASES).forEach(function (k) { consider(k, ALIASES[k]); });
    if (best) return { kind: 'near', make: best, typed: typed };
    return { kind: 'none', typed: typed };
  }

  function models(make) { return (MODELS[make] || []).slice(); }
  function groupOf(make) { return GROUP_OF[make] || null; }
  function catalogKey(make) { return CATALOG_KEYS[make] || String(make || '').toUpperCase(); }

  /* Newest model year first. Next year's models go on sale this year. */
  function years(now) {
    var max = (now || new Date()).getFullYear() + 1, out = [];
    for (var y = max; y >= MIN_YEAR; y--) out.push(y);
    return out;
  }

  /* ---------- browser helpers ---------- */

  function fillYears(sel) {
    var doc = sel.ownerDocument;
    years().forEach(function (y) {
      var o = doc.createElement('option'); o.value = String(y); o.textContent = String(y); sel.appendChild(o);
    });
  }

  /* Fill a make <select>: a placeholder, the three groups, then Other. */
  function fillMakes(sel) {
    var doc = sel.ownerDocument;
    sel.innerHTML = '';
    var ph = doc.createElement('option'); ph.value = ''; ph.textContent = 'Select make'; sel.appendChild(ph);
    GROUPS.forEach(function (g) {
      var og = doc.createElement('optgroup'); og.label = g.label;
      g.makes.forEach(function (m) {
        var o = doc.createElement('option'); o.value = m; o.textContent = m; og.appendChild(o);
      });
      sel.appendChild(og);
    });
    var other = doc.createElement('option'); other.value = OTHER; other.textContent = 'Other: type your make'; sel.appendChild(other);
  }

  /* Wire a make field: the grouped menu, the "Other" text box and the
     already-on-the-list check.
       opts.select    the <select>
       opts.input     the text box shown for Other
       opts.box       an empty element for the question ("Did you mean ...?")
       opts.onChange  called whenever the chosen make may have changed
     Returns { value(), isOther(), isTyped(), kept(), validate(), set(make, kept), reset() }.
     validate() is false while a typed make still needs the member's answer. */
  function attach(opts) {
    var sel = opts.select, input = opts.input, box = opts.box;
    var doc = sel.ownerDocument;
    var onChange = opts.onChange || function () {};
    var keptNorm = '';   // the typed text the member chose to keep after "Did you mean ...?"

    fillMakes(sel);
    input.maxLength = MAKE_MAX;

    function isOther() { return sel.value === OTHER; }
    function typedText() { return clean(input.value); }
    function value() { return isOther() ? typedText() : sel.value; }
    function isTyped() { return isOther() && !!typedText(); }
    function kept() { return isTyped() && keptNorm === norm(typedText()) ? keptNorm : ''; }

    function clearBox() { box.innerHTML = ''; box.hidden = true; }
    function showInput(on) { input.style.display = on ? 'block' : 'none'; if (!on) input.value = ''; }

    function button(label, primary, fn) {
      var b = doc.createElement('button');
      b.type = 'button'; b.className = 'make-check-btn' + (primary ? ' primary' : '');
      b.textContent = label; b.addEventListener('click', fn);
      return b;
    }
    function fire() {
      onChange();
      try { sel.dispatchEvent(new root.Event('change', { bubbles: true })); } catch (e) {}
    }
    function useListed(make) {
      sel.value = make; showInput(false); keptNorm = ''; clearBox();
      fire();
      try { sel.focus(); } catch (e) {}
    }
    function ask(res) {
      box.innerHTML = '';
      var p = doc.createElement('p'); p.className = 'make-check-text';
      var row = doc.createElement('div'); row.className = 'make-check-row';
      if (res.kind === 'exact') {
        p.textContent = res.make + ' is already on our list.';
        row.appendChild(button('Use ' + res.make, true, function () { useListed(res.make); }));
      } else {
        p.textContent = 'Did you mean ' + res.make + '? It is already on our list.';
        row.appendChild(button('Yes, use ' + res.make, true, function () { useListed(res.make); }));
        row.appendChild(button('No, keep "' + res.typed + '"', false, function () {
          keptNorm = norm(res.typed); clearBox(); onChange();
        }));
      }
      box.appendChild(p); box.appendChild(row);
      box.hidden = false;
    }

    function validate() {
      if (!isOther()) { clearBox(); return true; }
      var res = check(input.value);
      if (res.kind === 'exact') { ask(res); return false; }
      if (res.kind === 'near' && keptNorm !== norm(res.typed)) { ask(res); return false; }
      clearBox();
      return true;
    }

    sel.addEventListener('change', function () {
      if (isOther()) {
        showInput(true);
        try { input.focus(); } catch (e) {}
      } else {
        showInput(false); keptNorm = '';
      }
      clearBox();
      onChange();
    });
    input.addEventListener('input', function () {
      if (keptNorm && keptNorm !== norm(input.value)) keptNorm = '';
      clearBox();
    });
    input.addEventListener('change', function () { validate(); onChange(); });

    function set(make, keptValue) {
      var m = clean(make);
      keptNorm = '';
      clearBox();
      if (!m) { sel.value = ''; showInput(false); return; }
      var listed = BY_NORM[norm(m)];
      if (listed) { sel.value = listed; showInput(false); return; }
      sel.value = OTHER; showInput(true); input.value = m;
      if (keptValue && keptValue === norm(m)) keptNorm = keptValue;
    }
    function reset() { set('', ''); }

    return { value: value, isOther: isOther, isTyped: isTyped, kept: kept, validate: validate, set: set, reset: reset };
  }

  var api = {
    OTHER: OTHER, MANUAL: MANUAL, MAKE_MAX: MAKE_MAX, MODEL_MAX: MODEL_MAX, MIN_YEAR: MIN_YEAR,
    GROUPS: GROUPS, ALIASES: ALIASES,
    norm: norm, clean: clean, all: all, find: find, distance: distance, check: check,
    models: models, groupOf: groupOf, catalogKey: catalogKey, years: years,
    fillYears: fillYears, fillMakes: fillMakes, attach: attach
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.BBMakes = api;
})(typeof window !== 'undefined' ? window : globalThis);
