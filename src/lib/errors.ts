/** An error with an HTTP status, mapped to a JSON response by route() in http.ts. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Extra response headers, e.g. Retry-After on 429. */
    public readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = 'HttpError';
  }
}
