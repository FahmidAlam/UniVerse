/** PostgREST and PostgreSQL codes for a table, column or function that is not there yet. */
export function isMissingFunctionOrSchemaError(err: {
  code?: string;
  message?: string;
} | null): boolean {
  if (!err) return false;
  const code = err.code ?? "";
  const msg = (err.message ?? "").toLowerCase();
  return (
    code === "PGRST202" ||
    code === "PGRST204" ||
    code === "PGRST205" ||
    code === "42883" ||
    code === "42P01" ||
    code === "42703" ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the table") ||
    msg.includes("does not exist")
  );
}
