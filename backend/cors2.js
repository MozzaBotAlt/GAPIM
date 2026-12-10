const ALLOWED_ORIGINS = [
"https://mozzabot.vercel.app/",
"https://lvm-psi.vercel.app/",
"http://localhost/",
"https://infositemrsm.vercel.app/",
"https://contact-mozzabot.vercel.app/",
"https://afcs-emaz.vercel.app/",
"https://qrag.vercel.app/",
"https://my-png-calc.vercel.app/",
];

export function createCorsOptions() {
return {
    origin(requestOrigin, callback) {
      // Allow requests without an Origin header (such as curl, Postman, or server-to-server calls)
    if (!requestOrigin) {
        return callback(null, true);
    }

    if (ALLOWED_ORIGINS.includes(requestOrigin)) {
        return callback(null, true);
    }

    return callback(
        new Error(`Origin not allowed by CORS: ${requestOrigin}`),
    );
    },
    methods: ["GET", "POST", "PUT", "OPTIONS"],
    allowedHeaders: [
    "Content-Type",
    "Authorization",
    "X-Requested-With",
    "X-Admin-Token",
    "X-Client-Token",
    "X-User-Token",
    "X-Session-Token",
    "X-API-Key",
    "X-Access-Token",
    ],
};
}
