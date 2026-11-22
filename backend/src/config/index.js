/**
 * The single, validated bcrypt cost used for every password and PIN hash.
 *
 * Cost 10 is the bare minimum in 2026 and an operator-set value such as 1
 * would silently create cheap hashes. Clamp to a floor of MIN_BCRYPT_ROUNDS
 * so a misconfigured PASSWORD_SALT can never weaken hashes while the server
 * still boots.
 */
const MIN_BCRYPT_ROUNDS = 12;

function readBcryptRounds(raw) {
    const parsed = parseInt(raw, 10);
    if (!Number.isInteger(parsed)) return MIN_BCRYPT_ROUNDS;
    return Math.max(MIN_BCRYPT_ROUNDS, parsed);
}

const BCRYPT_ROUNDS = readBcryptRounds(process.env.PASSWORD_SALT);

exports.BCRYPT_ROUNDS = BCRYPT_ROUNDS;

exports.CONFIG = {
    DATABASE_URL: process.env.DATABASE_URL,
    JWT_SECRET: process.env.JWT_SECRET,
    JWT_EXPIRY: process.env.JWT_EXPIRY || "15m",
    JWT_EXPIRY_REFRESH: process.env.JWT_EXPIRY_REFRESH || "30d",
    COOKIE_EXPIRY: process.env.COOKIE_EXPIRY || "300000",
    COOKIE_EXPIRY_REFRESH: process.env.COOKIE_EXPIRY_REFRESH || "2592000000",
    FRONTEND_DOMAIN: process.env.FRONTEND_DOMAIN || "http://localhost:5173",
    FRONTEND_DOMAIN_COOKIE: process.env.FRONTEND_DOMAIN_COOKIE || "localhost",
    PASSWORD_SALT: BCRYPT_ROUNDS,
    BCRYPT_ROUNDS: BCRYPT_ROUNDS,
    STRIPE_SECRET: process.env.STRIPE_SECRET,
    STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
    SMTP_HOST: process.env.SMTP_HOST,
    SMTP_PORT: process.env.SMTP_PORT,
    SMTP_EMAIL: process.env.SMTP_EMAIL,
    SMTP_PASSWORD: process.env.SMTP_PASSWORD,
    ENCRYPTION_KEY: process.env.ENCRYPTION_KEY
};

exports.LANGUAGES = [
    'ar',
    'en',
    'es',
    'fr',
    'hi',
    'ja',
    'ko'
]
