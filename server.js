import dotenv from 'dotenv';
import http from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';

const __dirname = dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: resolve(__dirname, '.env') });

const PORT = Number(process.env.PORT);
const FRONTEND_ORIGINS = (process.env.FRONTEND_ORIGIN)
  .split(',')
  .map((origin) => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);
const MAIL_TO = process.env.MAIL_TO ;
const MAIL_FROM_NAME = process.env.MAIL_FROM_NAME;

const requiredEnv = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS'];

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST,
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE || 'true') === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

const getAllowedOrigin = (req) => {
  const requestOrigin = req.headers.origin?.replace(/\/$/, '');

  if (requestOrigin && FRONTEND_ORIGINS.includes(requestOrigin)) {
    return requestOrigin;
  }

  return FRONTEND_ORIGINS[0];
};

const sendJson = (req, res, statusCode, payload) => {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': getAllowedOrigin(req),
    'Access-Control-Allow-Methods': 'POST, OPTIONS, GET',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(payload));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let body = '';

    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 1_000_000) {
        reject(new Error('Request body is too large.'));
        req.destroy();
      }
    });

    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });
  });

const clean = (value) => String(value || '').trim();

const escapeHtml = (value) =>
  clean(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');

const validateContact = ({ name, email, subject, message }) => {
  if (!name || !email || !subject || !message) {
    return 'Please fill all fields.';
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Please enter a valid email address.';
  }

  if (message.length > 5000) {
    return 'Message is too long.';
  }

  return null;
};

const handleContact = async (req, res) => {
  const missingEnv = requiredEnv.filter((key) => !process.env[key]);
  if (missingEnv.length > 0) {
    return sendJson(req, res, 500, {
      message: `Backend email config missing: ${missingEnv.join(', ')}`,
    });
  }

  const body = await readBody(req);
  const contact = {
    name: clean(body.name),
    email: clean(body.email),
    subject: clean(body.subject),
    message: clean(body.message),
  };

  const validationError = validateContact(contact);
  if (validationError) {
    return sendJson(req, res, 400, { message: validationError });
  }

  await transporter.sendMail({
    from: `"${MAIL_FROM_NAME}" <${process.env.SMTP_USER}>`,
    to: MAIL_TO,
    replyTo: contact.email,
    subject: `Portfolio Contact: ${contact.subject}`,
    text: [
      `Name: ${contact.name}`,
      `Email: ${contact.email}`,
      `Subject: ${contact.subject}`,
      '',
      contact.message,
    ].join('\n'),
    html: `
      <h2>New portfolio contact message</h2>
      <p><strong>Name:</strong> ${escapeHtml(contact.name)}</p>
      <p><strong>Email:</strong> ${escapeHtml(contact.email)}</p>
      <p><strong>Subject:</strong> ${escapeHtml(contact.subject)}</p>
      <p><strong>Message:</strong></p>
      <p>${escapeHtml(contact.message).replaceAll('\n', '<br>')}</p>
    `,
  });

  return sendJson(req, res, 200, { message: 'Message sent successfully.' });
};

const server = http.createServer(async (req, res) => {
  if (req.method === 'OPTIONS') {
    return sendJson(req, res, 204, {});
  }

  if (req.method === 'GET' && req.url === '/health') {
    return sendJson(req, res, 200, { status: 'ok' });
  }

  if (req.method === 'POST' && req.url === '/api/contact') {
    try {
      return await handleContact(req, res);
    } catch (error) {
      console.error('Contact email failed:', error);
      return sendJson(req, res, 500, {
        message: 'Message could not be sent right now.',
      });
    }
  }

  return sendJson(req, res, 404, { message: 'Not found.' });
});

server.listen(PORT, () => {
  console.log(`Contact backend running on http://localhost:${PORT}`);
});
