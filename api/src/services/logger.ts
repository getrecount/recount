import winston from 'winston';

const isProduction = process.env.NODE_ENV === 'production';

type SerializedError = {
  name: string;
  message: string;
  stack?: string;
  cause?: unknown;
  [key: string]: unknown;
};

// Error message and stack aren't enumerable, so JSON.stringify would log `{}`.
// Also keeps own fields like `code` or `status`.
function serializeError(err: Error): SerializedError {
  return {
    ...Object.fromEntries(Object.entries(err)),
    name: err.name,
    message: err.message,
    stack: err.stack,
    ...(err.cause !== undefined
      ? {
          cause:
            err.cause instanceof Error ? serializeError(err.cause) : err.cause
        }
      : {})
  };
}

const serializeErrors = winston.format((info) => {
  for (const [key, value] of Object.entries(info)) {
    if (value instanceof Error) {
      info[key] = serializeError(value);
    }
  }
  return info;
});

// Pass fields as metadata, not in the message, so they can be searched and grouped.
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL ?? (isProduction ? 'info' : 'debug'),
  defaultMeta: { service: 'api' },
  format: winston.format.combine(
    winston.format.errors({ stack: true }),
    serializeErrors()
  ),
  transports: [
    new winston.transports.Console({
      format: isProduction
        ? winston.format.combine(
            winston.format.timestamp(),
            winston.format.json()
          )
        : winston.format.simple()
    })
  ]
});

export default logger;
