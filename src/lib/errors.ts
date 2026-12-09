/** An error with an HTTP status, mapped to a JSON response by route() in http.ts. */
export class HttpError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'HttpError';
  }
}
