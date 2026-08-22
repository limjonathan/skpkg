export class SkpkgError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number = 1) {
    super(message);
    this.name = this.constructor.name;
    this.exitCode = exitCode;
  }
}

export class SkpkgUserError extends SkpkgError {
  constructor(message: string) {
    super(message, 1);
  }
}

export class SkpkgInfraError extends SkpkgError {
  constructor(message: string, cause?: unknown) {
    super(cause ? `${message}: ${describeCause(cause)}` : message, 2);
  }
}

export class ConflictError extends SkpkgUserError {
  constructor(message: string) {
    super(message);
  }
}

function describeCause(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}
