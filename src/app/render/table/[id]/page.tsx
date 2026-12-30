import { previewBasemaps } from "@/lib/basemap-offer";
import { TablePictureView } from "./TablePictureView";

/**
 * The page a table's small picture is taken of: its shapes on the basemap of
 * the previews, and nothing else. The picture service's browser alone has
 * something to draw here. It is handed the shapes and the view before the
 * page loads; the page itself holds no data and asks for none, so whoever
 * else opens it sees none.
 */
export default async function TablePicturePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <TablePictureView tableId={id} basemaps={previewBasemaps()} />;
}
