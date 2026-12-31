import { ApiError } from "@/lib/api/errors";
import { MAX_FIELD_LIST } from "@/lib/column-validation";
import { sanitizeSvgIcon } from "@/lib/icon-sanitize";
import type { UpdateLayerFields } from "@/lib/layer-admission";
import type { LayerStyle } from "@/lib/style/style";
import { isMoment } from "@/lib/time-bound";
import {
  isValidViz,
  isValidFilters,
  isValidLegendLabels,
  isValidLegendLabelsByKey,
  isValidLegendAttrs,
  LEGEND_CHANNELS,
  MAX_LEGEND_TEXT,
} from "@/lib/viz";

/**
 * A layer document's field rules: the shape each of a layer's own fields
 * must have, read from a body that may hold any of them. The layer write
 * takes a request's body through here; a layer read from elsewhere (an
 * archive's map document) is held to the same rules, so one rule set
 * admits both. What the fields mean against the layer's result (a style's
 * column references, SQL that draws geometry) is the admission's, after.
 */
/** Typed in the legend, a text can only be too long: said by how long it may
 * be. What holds anything but texts is refused by its shape instead. */
function refuseLongLegendText(what: string, held: unknown): void {
  const texts = held && typeof held === "object" ? Object.values(held).filter((one) => one !== null) : [];
  if (texts.every((one) => typeof one === "string") && texts.some((one) => one.length > MAX_LEGEND_TEXT))
    throw new ApiError("invalid_request", `${what} can have at most ${MAX_LEGEND_TEXT} characters.`, 400);
}

export function layerFieldsFromBody(body: Record<string, unknown>): UpdateLayerFields {
  const fields: UpdateLayerFields = {};
  if (body.name !== undefined) {
    if (typeof body.name !== "string")
      throw new ApiError("invalid_request", "name must be a string.", 400);
    fields.name = body.name;
  }
  if (body.sql !== undefined) {
    if (typeof body.sql !== "string" || body.sql.trim() === "")
      throw new ApiError(
        "invalid_request",
        "sql must be a non-empty string.",
        400,
      );
    fields.sql = body.sql;
  }
  if (body.visible !== undefined) {
    if (typeof body.visible !== "boolean")
      throw new ApiError("invalid_request", "visible must be a boolean.", 400);
    fields.visible = body.visible;
  }
  if (body.style !== undefined) {
    fields.style = body.style as LayerStyle;
  }
  if (body.tooltip !== undefined) {
    if (
      body.tooltip !== null &&
      (!Array.isArray(body.tooltip) ||
        !body.tooltip.every((f) => typeof f === "string") ||
        body.tooltip.length > MAX_FIELD_LIST)
    ) {
      throw new ApiError(
        "invalid_request",
        `tooltip must be an array of up to ${MAX_FIELD_LIST} field names, or null for automatic.`,
        400,
      );
    }
    fields.tooltip = body.tooltip as string[] | null;
  }
  if (body.popup !== undefined) {
    if (
      body.popup !== null &&
      (!Array.isArray(body.popup) ||
        !body.popup.every((f) => typeof f === "string") ||
        body.popup.length > MAX_FIELD_LIST)
    ) {
      throw new ApiError(
        "invalid_request",
        `popup must be an array of up to ${MAX_FIELD_LIST} field names, or null for automatic.`,
        400,
      );
    }
    fields.popup = body.popup as string[] | null;
  }
  if (body.publishedFields !== undefined) {
    if (
      body.publishedFields !== null &&
      (!Array.isArray(body.publishedFields) ||
        !body.publishedFields.every((f) => typeof f === "string") ||
        body.publishedFields.length > MAX_FIELD_LIST)
    ) {
      throw new ApiError(
        "invalid_request",
        `publishedFields must be an array of up to ${MAX_FIELD_LIST} ` +
          "field names, or null for the derived projection. " +
          "Fields the published map needs to render are always published.",
        400,
      );
    }
    fields.publishedFields = body.publishedFields as string[] | null;
  }
  if (body.inLegend !== undefined) {
    if (typeof body.inLegend !== "boolean")
      throw new ApiError("invalid_request", "inLegend must be a boolean.", 400);
    fields.inLegend = body.inLegend;
  }
  if (body.viz !== undefined) {
    if (!isValidViz(body.viz))
      throw new ApiError(
        "invalid_request",
        'viz must describe a valid visualization: "points", "hexbin" (cellKm, aggregate), "grid" (cellKm, aggregate), "heatmap" (radiusPx, intensity, weight), "arc"/"line" (origin, dest, height, targetColor), "icon" (glyph from the curated set, optional sanitized customSvg), or "cluster" (radiusPx, color, showCounts).',
        400,
      );
    // The sanitizer is the gate for custom icon markup: whatever
    // arrives is re-sanitized here, so only its accepted output is
    // ever stored — agents and the picker get the same rules. Its
    // invalid_request wordings pass through.
    const stated = body.viz as { type?: string; customSvg?: unknown };
    if (
      stated.type === "icon" &&
      typeof stated.customSvg === "string"
    ) {
      stated.customSvg = sanitizeSvgIcon(stated.customSvg).svg;
    }
    fields.viz = body.viz;
  }
  if (body.filters !== undefined) {
    if (!isValidFilters(body.filters))
      throw new ApiError(
        "invalid_request",
        "filters must be an array of range ({field, kind:'range', min, max}) or value-set ({field, kind:'values', values}) filters.",
        400,
      );
    // Well formed, and still no day of the calendar: the layer could be
    // stored, and never drawn. Ends that leave nothing between them draw.
    for (const filter of body.filters) {
      if (filter.kind !== "timerange") continue;
      const unknown = [filter.min, filter.max].find((bound) => bound !== null && !isMoment(bound));
      if (unknown)
        throw new ApiError(
          "invalid_request",
          `${unknown} does not exist. The filter on "${filter.field}" needs a date there is, such as 2025-02-28 or 2025-02-28T08:30:00.`,
          400,
        );
    }
    fields.filters = body.filters;
  }
  if (body.legendTitle !== undefined) {
    if (body.legendTitle !== null && typeof body.legendTitle !== "string")
      throw new ApiError("invalid_request", "legendTitle must be a text, or null for the layer name.", 400);
    refuseLongLegendText("The legend title", [body.legendTitle]);
    fields.legendTitle = body.legendTitle;
  }
  if (body.legendLabels !== undefined) {
    refuseLongLegendText("A legend label", body.legendLabels);
    if (body.legendLabels !== null && !isValidLegendLabels(body.legendLabels))
      throw new ApiError(
        "invalid_request",
        "legendLabels must be an array of short strings (null entries keep the automatic label), or null to reset all.",
        400,
      );
    fields.legendLabels = body.legendLabels;
  }
  if (body.legendLabelsByKey !== undefined) {
    refuseLongLegendText("A legend label", body.legendLabelsByKey);
    if (body.legendLabelsByKey !== null && !isValidLegendLabelsByKey(body.legendLabelsByKey))
      throw new ApiError(
        "invalid_request",
        "legendLabelsByKey must map keys of legend lines, such as \"fill:kind:=bus\", to short strings, or be null to reset all.",
        400,
      );
    fields.legendLabelsByKey = body.legendLabelsByKey;
  }
  if (body.legendAttrs !== undefined) {
    refuseLongLegendText("A variable name in the legend", body.legendAttrs);
    if (body.legendAttrs !== null && !isValidLegendAttrs(body.legendAttrs))
      throw new ApiError(
        "invalid_request",
        `legendAttrs must map legend channels (${LEGEND_CHANNELS.join(", ")}) to short attribute names, or a null value to hide that channel's attribute line; null for the whole field is all-automatic.`,
        400,
      );
    fields.legendAttrs = body.legendAttrs;
  }
  return fields;
}
