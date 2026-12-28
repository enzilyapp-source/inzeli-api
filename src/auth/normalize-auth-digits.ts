// Accept Arabic keyboards without stripping invalid characters or changing codes.
// Run before DTO validation; secrets and passwords must never use this transform.
export function normalizeAuthDigits(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.trim().replace(/[٠-٩۰-۹]/g, (digit) =>
    String(digit.charCodeAt(0) - (digit >= '۰' ? 0x06f0 : 0x0660)),
  );
}
