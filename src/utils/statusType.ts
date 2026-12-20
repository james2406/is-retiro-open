import type { StatusCode, StatusType } from "../types.js";

export function getStatusType(code: StatusCode): StatusType {
  if (code >= 5) return "closed";
  return code === 4 ? "restricted" : "open";
}
