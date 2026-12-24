'use strict';

function validateRequest(schema, source = 'body') {
  return (req, res, next) => {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message
      }));
      return res.status(400).json({
        success: false,
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed. Please check the submitted fields.',
        errors: details,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed.',
          details
        }
      });
    }
    req[source] = result.data;
    return next();
  };
}

module.exports = {
  validateRequest
};
