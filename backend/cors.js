export function createCorsOptions() {
  return {
    origin: (_origin, callback) => callback(null, true),
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "X-Requested-With", "X-Admin-Token"],
  };
}
