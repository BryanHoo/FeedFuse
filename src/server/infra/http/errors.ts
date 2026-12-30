import type { ZodError } from 'zod';

export function zodIssuesToFields(error: ZodError, root: 'body' | 'params' | 'query' = 'body') {
  // 字段名来自请求，不能把 constructor 等继承属性当成已有的校验提示。
  const fields: Record<string, string> = Object.create(null);
  for (const issue of error.issues) {
    if (root === 'query' && issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) fields[key] ??= '不支持的查询参数';
    } else {
      fields[issue.path.join('.') || root] ??= issue.message;
    }
  }
  return fields;
}

export class AppError extends Error {
  constructor(
    message: string,
    public code: string,
    public status: number,
    public fields?: Record<string, string>,
  ) {
    super(message);
  }
}

export class ValidationError extends AppError {
  constructor(message: string, fields: Record<string, string>) {
    super(message, 'validation_error', 400, fields);
  }
}

export class NotFoundError extends AppError {
  constructor(message = '未找到对应内容') {
    super(message, 'not_found', 404);
  }
}

export class ConflictError extends AppError {
  constructor(message = '当前操作暂时无法完成，请稍后重试', fields?: Record<string, string>) {
    super(message, 'conflict', 409, fields);
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = '请先登录') {
    super(message, 'unauthorized', 401);
  }
}

export class ForbiddenError extends AppError {
  constructor(message = '没有权限执行该操作') {
    super(message, 'forbidden', 403);
  }
}

export class ServiceUnavailableError extends AppError {
  constructor(message = '服务暂时不可用，请稍后重试') {
    super(message, 'service_unavailable', 503);
  }
}

export class TooManyRequestsError extends AppError {
  constructor(public retryAfterSeconds: number) {
    super('登录尝试过于频繁，请稍后重试', 'too_many_requests', 429);
  }
}
