import { Logger } from '@aws-lambda-powertools/logger';

/** Every logger made in this process (a Lambda): the request's keys reach them all. */
const loggers: Logger[] = [];

/**
 * Structured JSON logger. The level comes from POWERTOOLS_LOG_LEVEL (INFO by
 * default, decision 0005). Never log request bodies, credentials, or personal data.
 */
export function createLogger(serviceName: string): Logger {
  const logger = new Logger({ serviceName });
  loggers.push(logger);
  return logger;
}

/**
 * #164: the request's keys (API Gateway's requestId, as `apiRequestId`) on every logger in this
 * Lambda, the handler's and its helpers' (and, for the MCP server, the routes it calls), so a
 * report's Logs Insights query finds every line of the request. Each request replaces them.
 */
export function setRequestKeys(keys: { apiRequestId: string }): void {
  for (const logger of loggers) logger.appendKeys(keys);
}
