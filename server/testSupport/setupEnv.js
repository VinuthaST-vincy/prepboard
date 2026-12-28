// Import this FIRST in every test file. It pins a safe, self-contained test configuration
// before config/env.js is evaluated. dotenv never overrides variables that are already set,
// so a developer's real .env (Atlas credentials, SMTP password) is never used by tests.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = 'mongodb://127.0.0.1:27017/prepboard-test'; // never connected to; flow tests use an in-memory server
process.env.CLIENT_ORIGIN = 'http://localhost:5173';
process.env.ALLOWED_EMAIL_DOMAIN = 'rvce.edu.in';
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789-abcdefghijklmnop';
process.env.OTP_SECRET = 'test-otp-secret-9876543210-zyxwvutsrqponmlk';
process.env.BCRYPT_COST = '4';
process.env.ADMIN_EMAILS = 'admin@rvce.edu.in';
process.env.MODERATOR_EMAILS = 'spc@rvce.edu.in, faculty@rvce.edu.in';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
