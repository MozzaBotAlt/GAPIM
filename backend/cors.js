export function createCorsOptions({ allowedOrigins, isProduction }) {
  return {
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      if (allowedOrigins.length) {
        return callback(null, allowedOrigins.includes(origin));
      }
      return callback(null, !isProduction);
    },
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With"],
  };
}
