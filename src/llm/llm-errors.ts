export class LlmOutputError extends Error {
  readonly rawOutput?: string;

  constructor(message: string, rawOutput?: string) {
    super(message);
    this.name = 'LlmOutputError';
    this.rawOutput = rawOutput;
  }
}

export class LlmClientError extends Error {
  readonly statusCode?: number;
  readonly provider?: string;

  constructor(message: string, statusCode?: number, provider?: string) {
    super(message);
    this.name = 'LlmClientError';
    this.statusCode = statusCode;
    this.provider = provider;
  }
}
