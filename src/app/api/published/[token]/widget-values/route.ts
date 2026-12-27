import { privateResponse } from "@/lib/auth/http";
import { withRouteGate, gateHead, gateOnly } from "@/lib/auth/route-gate";
import { openingNumbers } from "@/lib/publish/opening-numbers";
import { holdsOf } from "@/lib/publish/publication-tag";
import { publishedJsonBody } from "@/lib/publish/published-body";
import { NextResponse } from "next/server";
import { ApiError, errorResponse } from "@/lib/api/errors";
import { publishedMessage } from "@/lib/api/error-catalogue";
import { resolvePublication, requirePublicationScope } from "@/lib/publish/publication-scope";
import {
  assertPublishedSelections,
  computeWidgetValues,
  type WidgetValues,
} from "@/lib/widget-service";
import { isValidSelections } from "@/lib/widgets";
import { admitPublishedRequest } from "@/lib/publish/source-admission";
import { readerWindow, underReaderWindow } from "@/lib/publish/reader-window";

type Params = { params: Promise<{ token: string }> };

const absent = () => new ApiError("not_found", "This map is not available.", 404);

/** A failed widget's message on the anonymous wire is the catalogue sentence
 * for its code; the raw engine text stays on the builder's
 * authenticated-equivalent lane. */
const wire = (values: WidgetValues): WidgetValues => ({
  ...values,
  widgets: values.widgets.map((w) => ("error" in w ? { ...w, error: publishedMessage(w.errorCode) } : w)),
});

/**
 * The numbers the map opens with (opening-numbers.ts): what every reader is
 * sent first, and most readers alone. They go out as the view does, under a
 * tag that names everything they were counted from. A browser, or a cache in
 * front, may keep them and asks again on every use: the request is admitted
 * and the link resolved first, and who holds the current numbers gets 304,
 * before anything is counted once their SQL is known to stay the same. Refusals, and numbers that may come out
 * otherwise by themselves, are never kept.
 */
async function readOpening(request: Request, { params }: Params) {
  try {
    const { token } = await params;
    admitPublishedRequest(request);
    const numbers = await openingNumbers(token, holdsOf(request), request.signal);
    if (!numbers) throw absent();
    if (numbers.tag === null) return privateResponse(NextResponse.json(wire(numbers.values!)));
    const headers = { etag: numbers.tag, "cache-control": "private, no-cache" };
    return numbers.values ? NextResponse.json(wire(numbers.values), { headers }) : new NextResponse(null, { status: 304, headers });
  } catch (error) {
    return privateResponse(errorResponse(error));
  }
}

/**
 * Widget values for a published view: the live half of the dashboard. Same
 * computation as the builder path, under the published-view guarantees: the
 * token must currently resolve, the map must ship widgets, reader-supplied
 * selections and the reader's window on the map's own timeline pass the same
 * validation and escaping as stored filters, and the shared viewer rate limit
 * applies. Unpublish cuts this off by
 * construction — the snapshot read is the authorization.
 *
 * What a reader asks for under choices of their own is never kept: a POST has
 * no "not changed" to answer with and no cache keeps it, and there are as many
 * such answers as choices, few of them asked for twice.
 */
async function read(request: Request, { params }: Params) {
  try {
    const { token } = await params;

    admitPublishedRequest(request);

    const body = await publishedJsonBody(request);
    const selections = body.selections ?? [];
    if (!isValidSelections(selections)) {
      throw new ApiError(
        "invalid_request",
        "selections must be a list of { widgetId, kind: values | range, … } " +
          "entries, at most one per widget.",
        400,
      );
    }
    const window = readerWindow(body.timeline);

    const snapshot = resolvePublication(token);
    if (!snapshot || !snapshot.map.widgetsPublished) throw absent();
    // A hidden widget is absent from the published payload, so a
    // retained id must behave exactly like an unknown one: its selection
    // resolves to nothing anywhere downstream —
    // never a filter through a card the surface no longer shows.
    const visible = new Set(
      snapshot.map.widgets.filter((w) => w.visible).map((w) => w.id),
    );
    const active = selections.filter((s) => visible.has(s.widgetId));
    // Reader selections must be evaluable before anything evaluates —
    // the induction half of the disclosure guard on this lane.
    await assertPublishedSelections(snapshot.scope,
      snapshot.map,
      snapshot.layers,
      active,
      request.signal,
    );
    const values = await computeWidgetValues(snapshot.scope,
      snapshot.map,
      await underReaderWindow(snapshot.scope, snapshot.map.timeline, snapshot.layers, window, request.signal),
      active,
      undefined,
      request.signal,
    );
    requirePublicationScope(snapshot.scope);
    return NextResponse.json(wire(values), {
      // Values are live truth for the current token row; never store them.
      headers: { "cache-control": "private, no-store" },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: Request, context: Params) { return withRouteGate(request, () => read(request, context)); }
export async function GET(request: Request, context: Params) { return withRouteGate(request, () => readOpening(request, context), { keeps: true }); }
export async function HEAD(request: Request, context: Params) { return gateHead(request, GET, context); }
export async function OPTIONS(request: Request) { return gateOnly(request); }
export async function PUT(request: Request) { return gateOnly(request); }
export async function DELETE(request: Request) { return gateOnly(request); }
export async function PATCH(request: Request) { return gateOnly(request); }
