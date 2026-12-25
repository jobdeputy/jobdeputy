/**
 * #1196: US towns read only beside their own state's code, for the nine codes that are also
 * another country's or its state's ("CA": Canada; "WA": Western Australia). "Hawthorne, CA" is
 * California's; "Waterloo, CA" says nothing sure. Such a town alone, or in a title, is no place.
 *
 * From GeoNames' places of 10,000 people or more (CC BY 4.0;
 * packages/catalog/data/places/README.md), less the pack's own cities and every name that is
 * also a place of 5,000 or more in the country of that code. "Ontario, CA" is left out by hand.
 */
export const US_TOWNS: Readonly<Record<string, string>> = {
  AR: `
    Arkadelphia|Batesville|Benton|Blytheville|Bryant|Cabot|Camden|Centerton|Conway|El Dorado|
    Fayetteville|Forrest City|Fort Smith|Harrison|Helena-West Helena|Hot Springs|
    Hot Springs Village|Jacksonville|Jonesboro|Magnolia|Malvern|Marion|Maumelle|Mountain Home|
    North Little Rock|Paragould|Pine Bluff|Rogers|Russellville|Searcy|Sherwood|Siloam Springs|
    Springdale|Texarkana|Van Buren|West Memphis
  `,
  CA: `
    Adelanto|Agoura|Agoura Hills|Agua Caliente|Alameda|Alamo|Albany|Alhambra|Aliso Viejo|
    Alpine|Altadena|American Canyon|Anderson|Antelope|Antioch|Apple Valley|Arcadia|Arcata|
    Arden-Arcade|Arroyo Grande|Artesia|Arvin|Ashland|Atascadero|Atwater|Auburn|Avenal|
    Avocado Heights|Azusa|Baldwin Park|Banning|Barstow|Barstow Heights|Bay Point|Bayside|
    Bayview-Hunters Point|Bell|Bell Gardens|Bellflower|Benicia|Big Bear City|Bloomington|
    Blythe|Bonita|Bostonia|Brawley|Brea|Buena Park|Burlingame|Calexico|California City|
    Camarillo|Cameron Park|Camp Pendleton South|Campbell|Canyon Lake|Capitola|Carmichael|
    Carpinteria|Carson|Casa de Oro-Mount Helix|Castaic|Castro Valley|Cathedral City|Ceres|
    Cerritos|Cherryland|Chico|Chino|Chino Hills|Chowchilla|Citrus|Citrus Heights|Claremont|
    Clayton|Clearlake|Clovis|Coachella|Coalinga|Colton|Commerce|Compton|Corcoran|Corona|
    Coronado|Corte Madera|Coto De Caza|Covina|Crestline|Cudahy|Cypress|Daly City|Dana Point|
    Danville|Davis|Del Aire|Delano|Desert Hot Springs|Diamond Bar|Diamond Springs|Dinuba|
    Discovery Bay|Dixon|Downey|Duarte|Dublin|East Hemet|East Los Angeles|East Palo Alto|
    East Rancho Dominguez|Eastvale|Edwards AFB|El Cajon|El Centro|El Cerrito|El Dorado Hills|
    El Monte|El Sobrante|Elk Grove|Emeryville|Encinitas|Escondido|Eureka|Exeter|Fair Oaks|
    Fallbrook|Farmersville|Fillmore|Florence-Graham|Florin|Folsom|Fontana|Foothill Farms|
    Fortuna|Foster City|Fountain Valley|Fullerton|Galt|Garden Acres|Garden Grove|Gardena|
    Gilroy|Glen Avon|Glendora|Goleta|Grand Terrace|Granite Bay|Grass Valley|Greenfield|
    Grover Beach|Hacienda Heights|Half Moon Bay|Hanford|Hawaiian Gardens|Hawthorne|Hayward|
    Healdsburg|Hemet|Hercules|Hermosa Beach|Hesperia|Highland|Hillsborough|Hollister|
    Home Gardens|Huntington Beach|Huntington Park|Imperial|Imperial Beach|Indio|Isla Vista|
    Jurupa Valley|Kerman|Kingsburg|La Cañada Flintridge|La Crescenta-Montrose|La Habra|
    La Mesa|La Mirada|La Palma|La Presa|La Puente|La Quinta|La Riviera|La Verne|Ladera Ranch|
    Lafayette|Laguna Beach|Laguna Hills|Laguna Niguel|Laguna Woods|Lake Arrowhead|
    Lake Elsinore|Lake Forest|Lake Los Angeles|Lakeland Village|Lakeside|Lamont|Lancaster|
    Larkspur|Lathrop|Lawndale|Lemon Grove|Lemoore|Lennox|Linda|Live Oak|Livermore|Livingston|
    Lodi|Loma Linda|Lomita|Lompoc|Los Alamitos|Los Altos|Los Banos|Los Gatos|Los Osos|Lynwood|
    Madera|Magalia|Malibu|Manhattan Beach|Manteca|Marina|Martinez|Marysville|McFarland|
    McKinleyville|Mead Valley|Mendota|Menifee|Merced|Mill Valley|Millbrae|Milpitas|
    Mission Viejo|Modesto|Monrovia|Montclair|Montebello|Monterey|Moorpark|Moraga|
    Moreno Valley|Morgan Hill|Morro Bay|Murrieta|Muscoy|Napa|National City|Newman|
    Newport Beach|Nipomo|Norco|North Auburn|North Highlands|North Tustin|Norwalk|Novato|
    Oak Park|Oakdale|Oakley|Oceanside|Oildale|Olivehurst|Orange|Orangevale|Orcutt|Orinda|
    Oroville|Oxnard|Pacific Grove|Pacifica|Palm Desert|Palm Springs|Palmdale|
    Palos Verdes Estates|Paramount|Parkway|Parlier|Paso Robles|Patterson|Pedley|Perris|
    Petaluma|Phelan|Pico Rivera|Piedmont|Pinole|Pittsburg|Placentia|Placerville|Pomona|
    Port Hueneme|Porterville|Poway|Prunedale|Quartz Hill|Ramona|Rancho Cordova|
    Rancho Cucamonga|Rancho Mirage|Rancho Palos Verdes|Rancho San Diego|
    Rancho Santa Margarita|Red Bluff|Redding|Redlands|Redondo Beach|Reedley|Rialto|Ridgecrest|
    Rio Linda|Ripon|Riverbank|Rocklin|Rohnert Park|Rosamond|Rosemead|Rosemont|Roseville|
    Rossmoor|Rowland Heights|Rubidoux|Salida|Salinas|San Anselmo|San Bruno|San Carlos|
    San Clemente|San Diego Country Estates|San Dimas|San Gabriel|San Jacinto|
    San Juan Capistrano|San Leandro|San Lorenzo|San Luis Obispo|San Marcos|San Marino|
    San Pablo|San Rafael|Sanger|Santa Barbara|Santa Clarita|Santa Cruz|Santa Fe Springs|
    Santa Maria|Santa Paula|Santa Rosa|Santee|Saratoga|Scotts Valley|Seal Beach|Seaside|Selma|
    Shafter|Shasta Lake|Sierra Madre|Simi Valley|Solana Beach|Soledad|Sonoma|South El Monte|
    South Gate|South Lake Tahoe|South Pasadena|South San Jose Hills|South Whittier|
    South Yuba City|Spring Valley|Stanford|Stanton|Stevenson Ranch|Suisun|Sun Village|
    Susanville|Tamalpais-Homestead Valley|Tehachapi|Temecula|Temple City|Thousand Oaks|Tracy|
    Truckee|Tulare|Turlock|Turtle Rock|Tustin|Twentynine Palms|Ukiah|Union City|Upland|
    Vacaville|Valencia|Valinda|Valle Vista|Vallejo|Vandenberg|Vandenberg AFB|Vandenberg SFB|Ventura|
    Victorville|Vincent|Vineyard|Visalia|Vista|Walnut|Walnut Creek|Walnut Park|Wasco|
    Watsonville|West Carson|West Covina|West Puente Valley|West Sacramento|
    West Whittier-Los Nietos|Westminster|Westmont|Whittier|Wildomar|Willowbrook|
    Winter Gardens|Winton|Woodcrest|Woodland|Yorba Linda|Yuba City|Yucaipa|Yucca Valley
  `,
  CO: `
    Arvada|Berkley|Black Forest|Brighton|Broomfield|Castle Pines North|Castle Rock|Cañon City|
    Centennial|Cherry Creek|Clifton|Columbine|Commerce City|Dakota Ridge|Durango|Edwards|
    Englewood|Erie|Evans|Federal Heights|Firestone|Fort Carson|Fort Morgan|Fountain|Frederick|
    Fruita|Golden|Grand Junction|Greeley|Greenwood Village|Highlands Ranch|Johnstown|
    Ken Caryl|Lafayette|Lakewood|Littleton|Lone Tree|Longmont|Louisville|Loveland|Montrose|
    Northglenn|Parker|Pueblo|Pueblo West|Security-Widefield|Sherrelwood|Steamboat Springs|
    Sterling|Superior|The Pinery|Thornton|Welby|Westminster|Wheat Ridge|Windsor
  `,
  DE: `
    Bear|Brookside|Dover|Glasgow|Hockessin|Lewes|Middletown|Milford|Pike Creek Valley|
    Rehoboth|Rehoboth Beach|Smyrna|Wilmington
  `,
  ID: `
    Ammon|Blackfoot|Burley|Caldwell|Chubbuck|Coeur d'Alene|Conda|Eagle|Eagle Foothills|
    Garden City|Hayden|Idaho Falls|Jerome|Kuna|Lewiston|Lewiston Orchards|Meridian|Moscow|
    Mountain Home|Nampa|Pocatello|Post Falls|Rexburg|Twin Falls
  `,
  IL: `
    Addison|Algonquin|Alsip|Alton|Antioch|Arlington Heights|Barrington|Bartlett|Batavia|
    Beach Park|Belleville|Bellwood|Belvidere|Bensenville|Berwyn|Bloomingdale|Bloomington|
    Blue Island|Bolingbrook|Bourbonnais|Bradley|Bridgeview|Brookfield|Buffalo Grove|Burbank|
    Burr Ridge|Cahokia|Calumet City|Canton|Carbondale|Carol Stream|Carpentersville|Cary|
    Centralia|Champaign|Channahon|Charleston|Chatham|Chicago Heights|Chicago Ridge|Cicero|
    Collinsville|Columbia|Country Club Hills|Crest Hill|Crestwood|Crystal Lake|Danville|
    Darien|DeKalb|Decatur|Deerfield|Des Plaines|Dixon|Dolton|Downers Grove|East Moline|
    East Peoria|East Saint Louis|Edwardsville|Effingham|Elgin|Elk Grove Village|Elmhurst|
    Elmwood Park|Evanston|Evergreen Park|Fairview Heights|Forest Park|Fox Lake|Frankfort|
    Franklin Park|Freeport|Gages Lake|Galesburg|Geneva|Glen Carbon|Glen Ellyn|
    Glendale Heights|Glenview|Godfrey|Goodings Grove|Granite City|Grayslake|Gurnee|
    Hanover Park|Harvey|Hazel Crest|Herrin|Hickory Hills|Highland Park|Hinsdale|
    Hoffman Estates|Homer Glen|Homewood|Huntley|Jacksonville|Joliet|Justice|Kankakee|Kewanee|
    La Grange|La Grange Park|Lake Forest|Lake Zurich|Lake in the Hills|Lansing|Lemont|
    Libertyville|Lincoln|Lincolnwood|Lindenhurst|Lisle|Lockport|Lombard|Loves Park|Lyons|
    Machesney Park|Macomb|Marion|Markham|Matteson|Mattoon|Maywood|McHenry|Melrose Park|
    Midlothian|Minooka|Mokena|Moline|Montgomery|Morris|Morton|Morton Grove|Mount Prospect|
    Mount Vernon|Mundelein|New Lenox|Niles|Normal|Norridge|North Aurora|North Chicago|
    North Peoria|Northbrook|Northlake|O'Fallon|Oak Forest|Oak Lawn|Oak Park|Orland Park|
    Oswego|Ottawa|Palatine|Palos Heights|Palos Hills|Park Forest|Park Ridge|Pekin|Peoria|
    Plainfield|Plano|Pontiac|Prospect Heights|Quincy|Rantoul|Richton Park|River Forest|
    River Grove|Riverdale|Rock Island|Rockford|Rolling Meadows|Romeoville|Roscoe|Roselle|
    Round Lake|Round Lake Beach|Sauk Village|Schaumburg|Schiller Park|Shiloh|Shorewood|Skokie|
    South Elgin|South Holland|St. Charles|Sterling|Streamwood|Streator|Summit|Swansea|
    Sycamore|Taylorville|Tinley Park|Troy|Upper Alton|Urbana|Vernon Hills|Villa Park|
    Village of Campton Hills|Warrenville|Wasco|Washington|Waterloo|Wauconda|Waukegan|
    West Chicago|Westchester|Western Springs|Westmont|Wheaton|Wheeling|Wilmette|Winnetka|
    Wood Dale|Wood River|Woodridge|Woodstock|Worth|Yorkville|Zion
  `,
  IN: `
    Anderson|Auburn|Avon|Bedford|Beech Grove|Bloomington|Bluffton|Broad Ripple|Brownsburg|
    Carmel|Cedar Lake|Chesterton|Clarksville|Columbus|Connersville|Crawfordsville|Crown Point|
    Dyer|East Chicago|Elkhart|Evansville|Fairfield Heights|Fishers|Frankfort|Franklin|Gary|
    Goshen|Granger|Greencastle|Greenfield|Greensburg|Greenwood|Griffith|Hammond|Highland|
    Hobart|Huntington|Jasper|Jeffersonville|Kokomo|La Porte|Lafayette|Lake Station|Lawrence|
    Lebanon|Logansport|Madison|Marion|Martinsville|Merrillville|Michigan City|Mishawaka|
    Muncie|Munster|New Albany|New Castle|New Haven|Noblesville|North Madison|Peru|Plainfield|
    Plymouth|Portage|Richmond|Saint John|Schererville|Seymour|Shelbyville|South Bend|Speedway|
    Terre Haute|Valparaiso|Vincennes|Wabash|Warsaw|Washington|West Lafayette|Westfield|
    Yorktown|Zionsville
  `,
  MT: `
    Billings|Bozeman|Butte|Great Falls|Helena|Kalispell|Missoula
  `,
  WA: `
    Aberdeen|Anacortes|Arlington|Artondale|Bainbridge Island|Battle Ground|Bellingham|
    Bonney Lake|Bothell|Bothell West|Bremerton|Bryn Mawr-Skyway|Burien|Camano|Camas|Centralia|
    Cheney|City of Sammamish|Columbia City|Cottage Lake|Covington|Des Moines|
    East Hill-Meridian|East Renton Highlands|East Wenatchee|Eastmont|Edmonds|Elk Plain|
    Ellensburg|Enumclaw|Fairwood|Federal Way|Ferndale|Five Corners|Frederickson|Graham|
    Grandview|Hazel Dell|Inglewood-Finn Hill|Issaquah|Joint Base Lewis McChord|Kennewick|Kent|
    Klahanie|Lacey|Lake Forest Park|Lake Morton-Berrydale|Lake Stevens|Lakeland North|
    Lakeland South|Lakewood|Lea Hill|Longview|Lynden|Lynnwood|Maltby|Maple Valley|Martha Lake|
    Marysville|Mercer Island|Mill Creek|Mill Creek East|Monroe|Moses Lake|Mount Vernon|
    Mountlake Terrace|Mukilteo|North Creek|Oak Harbor|Olympia|Orchards|Parkland|Pasco|
    Picnic Point-North Lynnwood|Port Angeles|Port Orchard|Poulsbo|Prairie Ridge|Pullman|
    Puyallup|Richland|Salmon Creek|Sammamish|SeaTac|Sedro-Woolley|Shoreline|Silver Firs|
    Silverdale|Snoqualmie|South Hill|Spanaway|Spokane Valley|Sunnyside|Tri-Cities|Tukwila|
    Tumwater|Union Hill-Novelty Hill|University Place|Vashon|Walla Walla|Washougal|Wenatchee|
    West Lake Sammamish|West Lake Stevens|West Richland|West Valley|White Center|Woodinville|
    Yakima
  `,
};
