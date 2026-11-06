const {CONFIG} = require("./index")
const nodemailer = require("nodemailer")
const logger = require("../utils/logger")

function isSecureTransport(port) {
    const raw = process.env.SMTP_SECURE || CONFIG.SMTP_SECURE || "";
    if (["true", "1", "yes"].includes(String(raw).trim().toLowerCase())) return true;
    if (["false", "0", "no"].includes(String(raw).trim().toLowerCase())) return false;
    return Number(port) === 465;
}

exports.mailTransport = async (options) => {
    const port = Number(CONFIG.SMTP_PORT) || 587;
    const secure = isSecureTransport(port);
    const transporter = nodemailer.createTransport({
        host: CONFIG.SMTP_HOST,
        port,
        secure,
        ...(secure ? {} : { requireTLS: true }),
        auth: {
            user: CONFIG.SMTP_EMAIL,
            pass: CONFIG.SMTP_PASSWORD,
        },
    });

    const message = {
        from: CONFIG.SMTP_EMAIL,
        to: options.to,
        subject: options.subject,
        html: options.html,
    };

    try {
        await transporter.sendMail(message);
    } catch (error) {
        logger.warn("Mail send failed, retrying once", {
            to: options.to,
            subject: options.subject,
            message: error?.message,
        });
        await transporter.sendMail(message);
    }
}
