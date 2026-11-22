// const { CONFIG } = require("../config/index")
const jsonwebtoken = require("jsonwebtoken");
const { CONFIG } = require("../config");

/**
 * Every token this application mints belongs to exactly one audience, and the
 * audience is part of the signed material. jsonwebtoken enforces it on verify,
 * so an access token can never be replayed as a refresh token, and a 2FA
 * challenge token can never be replayed as an access token — regardless of what
 * the payload happens to contain.
 *
 * `typ` mirrors the audience as a plain claim so logs and bug reports are
 * readable; the audience is what actually gates the verify.
 */
const AUDIENCE = {
    access: "restropro:access",
    refresh: "restropro:refresh",
    twoFactor: "restropro:2fa",
};

const signFor = (payload, type) =>
    jsonwebtoken.sign({ ...payload, typ: type }, CONFIG.JWT_SECRET, {
        expiresIn: type === "refresh" ? CONFIG.JWT_EXPIRY_REFRESH : CONFIG.JWT_EXPIRY,
        issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
        audience: AUDIENCE[type],
        algorithm: "HS256",
    });

exports.AUDIENCE = AUDIENCE;

exports.generateAccessToken = (payload) => signFor(payload, "access");

exports.generateRefreshToken = (payload) => signFor(payload, "refresh");

/**
 * Verify a token of an expected type.
 *
 * The type is not a hint: a token minted with a different audience throws, as
 * does a legacy token that carries no audience at all. Both must force a fresh
 * sign in rather than be treated as a valid session.
 *
 * @param {string} token
 * @param {"access"|"refresh"|"twoFactor"} [type]
 * @returns {object} the decoded payload
 */
exports.verifyToken = (token, type = "access") => {
    const audience = AUDIENCE[type];
    if (!audience) throw new Error(`Unknown token type: ${type}`);

    const decodedToken = jsonwebtoken.verify(token, CONFIG.JWT_SECRET, {
        issuer: CONFIG.FRONTEND_DOMAIN_COOKIE,
        audience,
        algorithms: ["HS256"],
    });

    if (decodedToken.typ !== type) {
        throw new Error(`Token type mismatch: expected ${type}, got ${decodedToken.typ}`);
    }

    return decodedToken;
};
