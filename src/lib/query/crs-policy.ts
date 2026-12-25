import { GEOCENTRIC, GRIDS } from "./crs-grids";

/** The longest text that is looked at. A good definition has a few thousand signs. */
const LONGEST = 100_000;

/** Whether a coordinate definition may make the projection library open a file.
 *
 * Values are inspected here, never files. Native projection I/O is independent
 * of DuckDB's filesystem fence, so this comes before PROJ sees them, including
 * values evaluated from a dataset column. Only what can be told whole is let
 * through: an authority's code, a system's name, and a definition in one of
 * PROJ's three writings with no part that is unknown here. Everything else
 * counts as referencing a file. `grids` lets a grid through that PROJ knows by
 * its name. That is for files: one made elsewhere may hold a national system
 * with its shift, and nobody can change it, while whoever writes SQL can give
 * the code. */
export function crsReferencesFile(text: string, grids = false): boolean {
  if (text.length > LONGEST || text.includes("\0")) return true;
  // PROJ reads a WKT in round brackets too. A name may have such brackets, but
  // not behind the name of a part.
  if (NAMED.test(text)) return NODES.has(/^\s*(\w+)\s*\(/.exec(text)?.[1].toUpperCase() ?? "");
  try {
    if (/^[ \t\r\n]*\{/.test(text)) return !plainJson(JSON.parse(text), grids);
    // Nobody reads on behind the end of a WKT, where some programs set a ";".
    return !(WKT.test(text) ? nodesOf(text.replace(/\][\t-\r ]*;[\t-\r ]*$/, "]")).every((node) => plainNode(node, grids)) : plainParameters(text, grids));
  } catch {
    return true;
  }
}

/** The same for a type, which holds a geometry's system, as in
 * `GEOMETRY('<crs>')`. It came with a file, or could have. */
export function typeReferencesFile(type: string): boolean {
  return [...type.matchAll(/GEOMETRY\('([^']*(?:''[^']*)*)'\)/g)].some(([, crs]) => crsReferencesFile(crs.replaceAll("''", "'"), true));
}

/** A name without the signs of the three writings, a code behind its authority,
 * codes set together in a URN, and the address of a code at the OGC, which the
 * libraries take the code from and do not ask. */
const NAMED = /^(?:[^:=,"“[\]{}]*|(?!\s*[a-z_]+\s*[[(])[^:="“{}]*|\s*[\w.-]+(?::[\w.+*@-]*)+\s*|\s*(?:urn:[\w-]+:def:crs,crs|auto2?):[\w.,:+-]*\s*|\s*https?:\/\/(?:www\.)?opengis\.net\/def\/crs[\w./:#?&=%+-]*\s*)$/i;

/** One grid or several to try in turn, each of which may be missing where an
 * "@" stands before it: PROJ's null grid, which is no file, and those it knows
 * where asked. */
function plainGrid(named: string, grids: boolean): boolean {
  return named.split(",").every((one) => {
    const name = one.replace(/^@/, "");
    return name === "null" || grids && GRIDS.has(name);
  });
}

const PARAMETERS = new Set(`a b R R_A R_V R_a R_g R_h R_lat_a R_lat_g e es f rf ellps datum towgs84 pm axis units to_meter vunits vto_meter
  proj type title wktext no_defs over geoc geoid_crs lon_wrap k k_0 x_0 y_0 z_0 h_0 lat_0 lat_1 lat_2 lat_3 lat_b lat_ts lon_0 lon_1 lon_2 lon_3 lonc
  alpha azi gamma theta tilt h m n q s W M ns zone south approx algo aperture czech guam hyperbolic lsat mode no_cut no_off no_rot no_uoff
  north_square south_square orient path phdg_0 plat_0 plon_0 rescale resolution rot_xy scrollx scrolly shape sweep t_epoch UVtoST
  o_proj o_alpha o_lat_1 o_lat_2 o_lat_c o_lat_p o_lon_1 o_lon_2 o_lon_c o_lon_p`.split(/\s+/));
/** The writing with a "+" before each parameter. PROJ takes white space for
 * their end, but not beside a "," or a "=". A ";", a "#" and a quoted value
 * have a meaning of their own to it, and none that anybody needs. */
function plainParameters(text: string, grids: boolean): boolean {
  const parts = text.split(/[\t-\r ]+/).join(" ").trim().replace(/ ?([,=]) ?/g, "$1").split(" ");
  return parts.every((part) => {
    const [, name, value = ""] = /^\+*(\w+)(?:=([^"=;#][^=;#]*))?$/.exec(part) ?? [];
    if (name === "nadgrids" || name === "geoidgrids") return plainGrid(value, grids);
    // The legacy authority syntax resolves in the bundled CRS database.
    return name === "init" ? /^(?:epsg:\d+|ignf:\w+)$/i.test(value) : PARAMETERS.has(name);
  });
}
/** The name of an operation's method. One of PROJ's own carries parameters. */
const plainMethod = (name: string, grids: boolean) => !/^PROJ[^\w]/i.test(name) || plainParameters(name.replace(/^PROJ /, "proj="), grids);
/** The name of a geoid model. PROJ's own are files. */
const plainModel = (name: string, grids: boolean) => !/^PROJ /i.test(name) || plainGrid(name.slice(5), grids);

/** What PROJ reads as WKT and as nothing else. */
const WKT = /^[ \t\r\n]*(?:(?:GEOG|GEOC|PROJ|VERT)CS|(?:VERT|COMPD|LOCAL)_CS|(?:GEOD|GEOG|PROJ|VERT|COMPOUND|ENG|BOUND|DERIVEDPROJ)CRS)[\t-\r ]*\[/i;
const NODES = new Set(`GEOCCS GEOGCS DATUM UNIT SPHEROID AXIS PRIMEM AUTHORITY PROJCS PROJECTION PARAMETER VERT_CS VERTCS VERT_DATUM COMPD_CS TOWGS84 EXTENSION
  LOCAL_CS LOCAL_DATUM LINUNIT METADATA GEODCRS LENGTHUNIT ANGLEUNIT SCALEUNIT TIMEUNIT ELLIPSOID CS ID PROJCRS BASEGEODCRS MERIDIAN BEARING ORDER ANCHOR
  ANCHOREPOCH CONVERSION METHOD REMARK GEOGCRS BASEGEOGCRS SCOPE AREA BBOX CITATION URI VERTCRS VDATUM COMPOUNDCRS PARAMETERFILE SOURCECRS TARGETCRS
  INTERPOLATIONCRS OPERATIONACCURACY BOUNDCRS ABRIDGEDTRANSFORMATION DERIVINGCONVERSION VERTICALEXTENT TIMEEXTENT USAGE DYNAMIC FRAMEEPOCH MODEL
  VELOCITYGRID ENSEMBLE MEMBER ENSEMBLEACCURACY DERIVEDPROJCRS BASEPROJCRS EDATUM ENGCRS BASEVERTCRS BASEENGCRS VERSION GEOIDMODEL GEODETICCRS
  GEODETICDATUM PROJECTEDCRS PRIMEMERIDIAN GEOGRAPHICCRS TRF VERTICALCRS VERTICALDATUM VRF ENGINEERINGDATUM ENGINEERINGCRS RANGEMEANING AXISMINVALUE AXISMAXVALUE`.split(/\s+/));
/** How many parts may stand in one another. PROJ takes no more in WKT. */
const DEPTH = 16;
interface WktNode { value: string; name: string; children: WktNode[] }
/** The nodes of a WKT text. PROJ and the geospatial reader each take a text
 * apart in their own way, so only one that both read alike is read here. One
 * with round brackets or round quotes throws, and so does one with an empty
 * part, with a part begun again or with anything between its parts. */
function nodesOf(text: string): WktNode[] {
  const token = /[\t-\r ]*("(?:[^"]|"")*"|[^"“”[\](),\t-\r ]*)[\t-\r ]*([[\],]|$)/y;
  const open: WktNode[] = [{ value: "", name: "", children: [] }];
  for (let closed = false; ;) {
    const [, value, sign] = token.exec(text)!, node: WktNode = { value: value.toUpperCase(), name: value.replace(/^"|"$/g, ""), children: [] };
    if (closed ? value || sign === "[" : !value) throw new Error();
    if (!closed) open.at(-1)!.children.push(node);
    closed = sign === "]";
    if (sign === "[") open.push(node);
    if (closed) open.pop();
    if (!open.length || open.length > DEPTH + 1) throw new Error();
    if (!sign) return open[0].children;
  }
}
/** The parts whose texts mean more than a name. A quote inside such a text is
 * read in two ways. */
const MEANING = new Set(["EXTENSION", "PARAMETERFILE", "PARAMETER", "METHOD", "PROJECTION", "GEOIDMODEL"]);
/** An area of use that lies on the map, from its south and west to its north
 * and east. One over the map's edge begins before the right end and ends behind
 * the left one. */
const plainArea = (...sides: unknown[]) => [90, 180, 90, 180].every((end, i) => Math.abs(Number(sides[i])) <= end) && Number(sides[1]) !== 180 && Number(sides[3]) !== -180;
/** The axes of a system that measures from the middle of the earth. */
const FROM_THE_MIDDLE = /^(?:Cartesian|spherical)$/i;
/** The code a system gives itself, its authority with and without a version. A
 * number is whole and fits into 32 bits. A text has up to nine digits, or begins
 * with no number, as "CRS84" does. The database, the reader and this look read
 * these alike. One of degrees on an ellipsoid with the code of a system from the
 * middle of the earth contradicts itself. */
const CODE = /^[\t-\r ]*(?:\d{0,9}[\t-\r ]*$|[^\d\s+.])/;
const plainCode = (authority: unknown, code: unknown, version?: unknown) => (typeof code === "number" ? Number.isInteger(code) && Math.abs(code) < 2 ** 31 : typeof code !== "string" || CODE.test(code))
  && [authority, `${authority}_${version}`].every((name) => !GEOCENTRIC.has(`${name}:${Number(code) || code}`.toUpperCase()));
/** The code at the end of a name, as in "ETRS89 (EPSG ID 4258)". PROJ takes it
 * for the system's own. */
function codeIn(name: string): string | undefined {
  const text = name.replace(/ \(deprecated\)$/, ""), at = text.indexOf(" (EPSG ID ");
  return at >= 0 && text.endsWith(")") ? text.slice(at + 10, -1) : undefined;
}
function plainNode({ value, children }: WktNode, grids: boolean): boolean {
  if (!children.length) return !NODES.has(value);
  const [{ name }, second] = children;
  if (value === "BBOX" && !plainArea(...children.map((child) => child.name))) return false;
  if (/^(?:BASE)?GEO[GD]\w*C(?:RS|S)$/.test(value) && !FROM_THE_MIDDLE.test(children.find((child) => child.value === "CS")?.children[0]?.name ?? "")
    && !(plainCode("EPSG", codeIn(name)) && children.every((child) => !/^(?:AUTHORITY|ID)$/.test(child.value) || plainCode(child.children[0]?.name, child.children[1]?.name, child.children[2]?.name)))) return false;
  if (MEANING.has(value) && children.some((child) => child.name.includes('"'))) return false;
  if (value === "EXTENSION") return children.length === 2 && (/^PROJ4$/i.test(name) ? plainParameters(second.name, grids) : /^PROJ4_GRIDS$/i.test(name) && plainGrid(second.name, grids));
  if (value === "PARAMETERFILE" && !(second && plainGrid(second.name, grids))
    || value === "PARAMETER" && name.includes("=")
    || (value === "METHOD" || value === "PROJECTION") && !plainMethod(name, grids)
    || value === "GEOIDMODEL" && !plainModel(name, grids)) return false;
  return NODES.has(value) && children.every((child) => plainNode(child, grids));
}

const MEMBERS = new Set(`$schema abbreviation accuracy anchor anchor_epoch area authority authority_citation axis base_crs bbox calendar code components conversion
  conversion_factor coordinateEpoch coordinate_system crs datum datum_ensemble deformation_model deformation_models direction east_longitude ellipsoid end
  frame_reference_epoch geoid_model geoid_models id ids interpolation_crs inverse_flattening longitude maximum maximum_value members meridian method minimum
  minimum_value name north_latitude parameters prime_meridian radius range_meaning remarks scope semi_major_axis semi_minor_axis source_crs south_latitude start
  steps subtype target_crs temporal_extent time_origin transformation type unit uri usages value version vertical_extent west_longitude`.split(/\s+/));
interface Code { authority: unknown; code: unknown; version: unknown }
/** PROJJSON. JSON is decoded before, so escaped keys and values have identical
 * treatment. A parameter with a text for its value names a file. */
function plainJson(value: unknown, grids: boolean, room = DEPTH): boolean {
  if (!value || typeof value !== "object") return true;
  if (!room) return false;
  if (Array.isArray(value)) return value.every((child) => plainJson(child, grids, room - 1));
  const { id, ids, coordinate_system: axes } = value as { id?: Code; ids?: Code[]; coordinate_system?: { subtype?: unknown } };
  if (["datum", "datum_ensemble", "base_crs", "coordinate_system"].some((key) => key in value) && !FROM_THE_MIDDLE.test(String(axes?.subtype))
    && ![id ?? [], ids ?? []].flat().every((one) => plainCode(one?.authority, one?.code, one?.version))) return false;
  const named = (child: unknown, plain: (name: string, grids: boolean) => boolean) => [child].flat().every((one) => plain(String((one as { name?: unknown } | null)?.name), grids));
  return Object.entries(value).every(([key, child]) => MEMBERS.has(key) && plainJson(child, grids, room - 1)
    && (key !== "bbox" || plainArea(child?.south_latitude, child?.west_longitude, child?.north_latitude, child?.east_longitude))
    && (key !== "parameters" || [child].flat().every((one) => !String(one?.name).includes("=") && (typeof one?.value !== "string" || plainGrid(one.value, grids))))
    && (key !== "method" || named(child, plainMethod)) && (!key.startsWith("geoid_model") || named(child, plainModel)));
}
