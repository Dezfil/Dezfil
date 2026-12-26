/** The bytes that answers of the engine's process carry in their columns,
 * however deep they lie. */
export function bytesSent(answer: unknown): number {
  if (ArrayBuffer.isView(answer)) return answer.byteLength;
  return answer && typeof answer === "object" ? Object.values(answer).reduce((sum: number, part) => sum + bytesSent(part), 0) : 0;
}
