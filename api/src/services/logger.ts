import { inspect } from 'node:util';

import chalk from 'chalk';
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

const LEVEL_COLOURS: Record<string, (text: string) => string> = {
  error: chalk.red,
  warn: chalk.yellow,
  info: chalk.cyan
};

function statusColour(status: number): (text: string) => string {
  return status >= 500 ? chalk.red : status >= 400 ? chalk.yellow : chalk.green;
}

// For reading in a terminal: one short line per request, and errors with their
// stack on lines of their own. Production logs every field, as JSON.
export function devLine(info: Record<string, unknown>): string {
  const { level, message, service: _service, stack, ...fields } = info;
  const time = chalk.dim(new Date().toLocaleTimeString('en-GB'));

  if (message === 'request') {
    const status = Number(fields.status);
    return `${time} ${statusColour(status)(String(status))} ${fields.method} ${fields.path} ${chalk.dim(`${fields.durationMs}ms`)}`;
  }

  const colour = LEVEL_COLOURS[String(level)] ?? chalk.dim;
  const errors = typeof stack === 'string' ? [stack] : [];
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value instanceof Error) {
      // Includes its stack, cause and own fields.
      errors.push(inspect(value));
    } else if (value !== undefined) {
      rest[key] = value;
    }
  }
  const details =
    Object.keys(rest).length > 0
      ? ` ${chalk.dim(inspect(rest, { depth: 6, breakLength: Infinity }))}`
      : '';
  return [
    `${time} ${colour(String(level))} ${message}${details}`,
    ...errors
  ].join('\n');
}

// Pass fields as metadata, not in the message, so they can be searched and grouped.
const logger = winston.createLogger({
  level: process.env.LOG_LEVEL || 'info',
  defaultMeta: { service: 'api' },
  format: winston.format.errors({ stack: true }),
  transports: [
    new winston.transports.Console({
      format: isProduction
        ? winston.format.combine(
            serializeErrors(),
            winston.format.timestamp(),
            winston.format.json()
          )
        : winston.format.printf(devLine)
    })
  ]
});

export default logger;
