import { expect, it } from "vitest";
import { crsReferencesFile } from "./crs-policy.mjs";

// Definitions as other programs write them, shortened where a part comes again.
const bessel = 'SPHEROID["Bessel 1841",6377397.155,299.1528128,AUTHORITY["EPSG","7004"]]';
const gauss = (datum: string) => `PROJCS["DHDN / 3-degree Gauss-Kruger zone 3",GEOGCS["DHDN",DATUM["Deutsches_Hauptdreiecksnetz",${bessel}${datum},AUTHORITY["EPSG","6314"]],PRIMEM["Greenwich",0,AUTHORITY["EPSG","8901"]],UNIT["degree",0.0174532925199433,AUTHORITY["EPSG","9122"]]],PROJECTION["Transverse_Mercator"],PARAMETER["latitude_of_origin",0],PARAMETER["central_meridian",9],PARAMETER["scale_factor",1],PARAMETER["false_easting",3500000],PARAMETER["false_northing",0],UNIT["metre",1,AUTHORITY["EPSG","9001"]],AXIS["Northing",NORTH],AXIS["Easting",EAST],AUTHORITY["EPSG","31467"]]`;
const mercator = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],UNIT["metre",1],EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"],AUTHORITY["EPSG","3857"]]';
const esri = 'GEOGCS["GCS_ETRS_1989",DATUM["D_ETRS_1989",SPHEROID["GRS_1980",6378137.0,298.257222101]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';
const height = 'VERTCS["EGM96_Geoid",VDATUM["EGM96_Geoid"],PARAMETER["Vertical_Shift",0.0],PARAMETER["Direction",1.0],UNIT["Meter",1.0]]';

it.each<[string, string]>([
  ...["EPSG:4326", "epsg:25832", "EPSG:25832+5783", "OGC:CRS84", "CRS:84", "ESRI:102100", "IGNF:LAMB93", "IAU_2015:30100", "urn:ogc:def:crs:OGC:1.3:CRS84", "urn:ogc:def:crs:EPSG::25832", "urn:ogc:def:crs,crs:EPSG::25832,crs:EPSG::5783",
    "urn:adv:crs:ETRS89_UTM32*DE_DHHN92_NH", "http://www.opengis.net/def/crs/EPSG/0/25832", "https://www.opengis.net/def/crs-compound?1=http://www.opengis.net/def/crs/EPSG/0/4326&2=http://www.opengis.net/def/crs/EPSG/0/5783", "AUTO:42001,99,8888"].map((code): [string, string] => ["a code", code]),
  ...["", "WGS84", "ETRS89 / UTM zone 32N", "NAD83(HARN) / WISCRS Kenosha, Milwaukee, Ozaukee and Racine (m)", "S-JTSK [JTSK03] / Krovak East North", "MGI (Ferro) / Austria GK West Zone", "ETRS89 / TM35FIN(E,N)"].map((name): [string, string] => ["a name", name]),
  ["Germany", "+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 +ellps=bessel +towgs84=598.1,73.7,418.2,0.202,0.045,-2.455,6.7 +units=m +no_defs"],
  ["Great Britain", "+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +units=m +no_defs +type=crs"],
  ["Switzerland", "+proj=somerc +lat_0=46.9524055555556 +lon_0=7.43958333333333 +k_0=1 +x_0=2600000 +y_0=1200000 +ellps=bessel +towgs84=674.374,15.056,405.346,0,0,0,0 +units=m +no_defs"],
  ["Czechia", "+proj=krovak +lat_0=49.5 +lon_0=24.8333333333333 +alpha=30.2881397527778 +k=0.9999 +x_0=0 +y_0=0 +ellps=bessel +units=m +no_defs"],
  ["France, by degrees and minutes", `+proj=lcc +lat_1=45d53'56.108"N +lat_2=47d41'45.652"N +lat_0=46d48'N +lon_0=2d20'14.025"E +x_0=600000 +y_0=2200000 +ellps=clrk80ign +pm=paris +units=m +no_defs`],
  ["a turned pole", "+proj=ob_tran +o_proj=longlat +o_lon_p=0 +o_lat_p=39.25 +lon_0=18 +R=6371229 +no_defs"],
  ["the web map", "+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"],
  ["room and a line break", " proj=longlat  datum=WGS84\n\ttowgs84=0, 0, 0 no_defs "], ["the legacy writing", "+init=epsg:4326"],
  ["WKT", gauss("")], ["WKT of the web map", mercator], ["WKT with a null grid", gauss(',EXTENSION["PROJ4_GRIDS","@null"]')],
  ["WKT of ArcGIS", esri], ["WKT of ArcGIS for a height", height], ["WKT of ArcGIS with a height", `${esri},${height}`],
  ["WKT with a mark at its end", `${esri} ;\r\n`],
  ["WKT 2 of a planet, measured from its middle", 'GEODCRS["Mars (2015) / Ocentric",DATUM["Mars (2015)",ELLIPSOID["Mars (2015)",3396190,169.894447223612,LENGTHUNIT["metre",1]]],PRIMEM["Reference Meridian",0],CS[spherical,2],AXIS["planetocentric latitude (U)",north],AXIS["planetocentric longitude (V)",east],ANGLEUNIT["degree",0.0174532925199433],ID["IAU_2015",49902]]'],
  ["WKT with a quote in a name", mercator.replace("WGS 84 / Pseudo-Mercator", 'Netz ""Alt"" Köln')],
  ["WKT with its code in the name", esri.replace("GCS_ETRS_1989", "GCS_ETRS_1989 (EPSG ID 4258)")],
  ["WKT with its area", esri.replace(/\]$/, ',METADATA["Europe",-16.1,32.88,40.18,84.73,0.0,0.0174532925199433,0.0,1258]]')],
  ["WKT 2 on several lines", `GEOGCRS["ETRS89",\n    ENSEMBLE["European Terrestrial Reference System 1989 ensemble",\n        MEMBER["European Terrestrial Reference Frame 1989"],\n        ELLIPSOID["GRS 1980",6378137,298.257222101,\n            LENGTHUNIT["metre",1]],\n        ENSEMBLEACCURACY[0.1]],\n    PRIMEM["Greenwich",0,\n        ANGLEUNIT["degree",0.0174532925199433]],\n    CS[ellipsoidal,2],\n        AXIS["geodetic latitude (Lat)",north,\n            ORDER[1]],\n        AXIS["geodetic longitude (Lon)",east,\n            ORDER[2]],\n    USAGE[\n        SCOPE["Spatial referencing."],\n        AREA["Europe: Albania; Andorra; a part = [here]."],\n        BBOX[32.88,-16.1,84.73,40.18]],\n    ID["EPSG",4258]]`],
  ["WKT 2 with a turned pole", 'GEOGCRS["unnamed",BASEGEOGCRS["unknown",DATUM["unnamed",ELLIPSOID["Sphere",6371229,0]]],DERIVINGCONVERSION["unknown",METHOD["PROJ ob_tran o_proj=longlat"],PARAMETER["o_lon_p",0],PARAMETER["o_lat_p",39.25],PARAMETER["lon_0",18]],CS[ellipsoidal,2],AXIS["longitude",east],AXIS["latitude",north],ANGLEUNIT["degree",0.0174532925199433]]'],
  ["WKT 2 with a geoid model", 'VERTCRS["NAVD88 height",VDATUM["North American Vertical Datum 1988"],CS[vertical,1],AXIS["up",up],LENGTHUNIT["metre",1],GEOIDMODEL["GEOID12B"]]'],
  ["JSON", JSON.stringify({ $schema: "https://proj.org/schemas/v0.7/projjson.schema.json", type: "ProjectedCRS", name: "ETRS89 / UTM zone 32N", base_crs: { name: "ETRS89", datum: { type: "GeodeticReferenceFrame", name: "Unknown based on GRS80 ellipsoid using towgs84=0,0,0", ellipsoid: { name: "GRS 1980", semi_major_axis: 6378137, inverse_flattening: 298.257222101 } } }, conversion: { name: "UTM zone 32N", method: { name: "Transverse Mercator", id: { authority: "EPSG", code: 9807 } }, parameters: [{ name: "Latitude of natural origin", value: 0, unit: "degree" }] }, coordinate_system: { subtype: "Cartesian", axis: [{ name: "Easting", abbreviation: "E", direction: "east", unit: "metre" }] }, scope: "Engineering survey.", area: "Europe", bbox: { south_latitude: 38.76, west_longitude: 6, north_latitude: 84.33, east_longitude: 12 }, id: { authority: "EPSG", code: 25832 } })],
])("lets a definition through that opens no file: %s", (_what, definition) => {
  expect(crsReferencesFile(definition), definition).toBe(false);
});

it.each([
  (grid: string) => `+proj=tmerc +lat_0=0 +lon_0=9 +k=1 +x_0=3500000 +y_0=0 +ellps=bessel +nadgrids=${grid} +units=m +no_defs`,
  (grid: string) => gauss(`,EXTENSION["PROJ4_GRIDS","${grid}"]`),
  (grid: string) => JSON.stringify({ type: "BoundCRS", transformation: { parameters: [{ name: "Latitude and longitude difference file", value: grid }] } }),
])("lets a grid through by its proper name only where asked", (definition) => {
  for (const grid of ["BETA2007.gsb", "@BETA2007.gsb", "de_adv_BETA2007.tif", "ntv2_0.gsb", "@conus", "us_nga_egm08_25.tif", "@conus,@alaska,@ntv2_0.gsb,@ntv1_can.dat", "ntf_r93.gsb,null", "@null,BETA2007.gsb",
    "g2003conus.gtx,g2003alaska.gtx,g2003h01.gtx,g2003p01.gtx", "g2012a_conus.gtx,g2012a_alaska.gtx,g2012a_guam.gtx,g2012a_hawaii.gtx,g2012a_puertorico.gtx,g2012a_samoa.gtx"]) {
    expect(crsReferencesFile(definition(grid)), grid).toBe(true);
    expect(crsReferencesFile(definition(grid), true), grid).toBe(false);
  }
  for (const other of ["beta2007.gsb", "BETA2007.tif", "@conus,grid"]) expect(crsReferencesFile(definition(other), true), other).toBe(true);
});

it("lets no definition through with a part that is not known", () => {
  const known = [esri, "+proj=longlat +ellps=GRS80 +no_defs", JSON.stringify({ type: "GeographicCRS", name: "a" })];
  for (const text of known) expect(crsReferencesFile(text), text).toBe(false);
  for (const text of [known[0].replace(/\]$/, ',OFFICE["harbour"]]'), `${known[1]} +office=harbour`, known[2].replace("}", ',"office":"harbour"}')]) expect(crsReferencesFile(text, true), text).toBe(true);
});

it("takes a system's own code as a plain whole number or as a name", () => {
  const system = (code: unknown) => JSON.stringify({ type: "GeographicCRS", name: "ETRS89", datum: { type: "GeodeticReferenceFrame", name: "a" }, id: { authority: "EPSG", code } });
  const written = (code: unknown) => [esri.replace(/\]$/, `,AUTHORITY["EPSG","${code}"]]`), esri.replace("GCS_ETRS_1989", `GCS_ETRS_1989 (EPSG ID ${code})`)];
  for (const code of [4258, 2 ** 31 - 1, 1 - 2 ** 31]) expect(crsReferencesFile(system(code)), String(code)).toBe(false);
  for (const code of [4258.5, 2 ** 31, -(2 ** 31), 2 ** 60]) expect(crsReferencesFile(system(code), true), String(code)).toBe(true);
  for (const code of ["4258", " 4258 ", "004258", "200043300", "CRS84", "LAMB93", "-1", ""]) for (const text of [system(code), ...written(code)]) expect(crsReferencesFile(text), text).toBe(false);
  for (const code of ["4258.0", "+4258", "4258e0", "0x10a2", "4258abc", "4258 b", "4258,1", ".4258", "2000433000"]) for (const text of [system(code), ...written(code)]) expect(crsReferencesFile(text, true), text).toBe(true);
  expect(crsReferencesFile(system(0).replace('"id":{"authority":"EPSG","code":0}', '"ids":[{"authority":"EPSG","code":4258.5}]'), true)).toBe(true);
});

it("lets no definition through with a null in it, behind which nobody reads", () => {
  for (const text of [esri.replace("GCS_ETRS_1989", "GCS\0ETRS_1989"), "ETRS89\0"]) expect(crsReferencesFile(text), text).toBe(true);
});

it("takes no definition in round brackets for a name", () => {
  for (const text of ["GEOGCS(harbour)", " vert_cs (harbour (metre))", "PROJCRS\n(harbour)"]) expect(crsReferencesFile(text, true), text).toBe(true);
  for (const name of ["MGI (Ferro) / Austria GK West Zone", "Harbour area (local)", "GEOGCS harbour"]) expect(crsReferencesFile(name), name).toBe(false);
});
