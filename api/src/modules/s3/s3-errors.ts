/** Erro no formato do S3: vira <Error><Code>…</Code></Error> com o status HTTP correspondente. */
export class S3Error extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
    message: string
  ) {
    super(message);
    this.name = 'S3Error';
  }

  static accessDenied(message = 'Access Denied'): S3Error {
    return new S3Error('AccessDenied', 403, message);
  }

  static notImplemented(what: string): S3Error {
    return new S3Error('NotImplemented', 501, `${what} não é suportado pela interface S3 do SID3`);
  }

  static invalidRequest(message: string): S3Error {
    return new S3Error('InvalidRequest', 400, message);
  }
}
