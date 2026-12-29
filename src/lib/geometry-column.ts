/**
 * Whether a column holds geometry, by the type the engine gives it: GEOMETRY,
 * or GEOMETRY with its coordinate system in brackets, which may be a whole
 * definition over several lines. The name also begins what is no geometry: the
 * kind of a shape (GEOMETRY_TYPE) and a list of shapes (GEOMETRY[]).
 *
 * The server chooses a layer's geometry by it, and the pages say by it
 * whether a result can become a layer. It imports nothing, so both can.
 */
export const isGeometryColumn = (type: string): boolean => /^GEOMETRY(?:\(.*\))?$/s.test(type);
