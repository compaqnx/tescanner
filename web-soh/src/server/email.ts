/**
 * Outgoing e-mail: account verification and password reset.
 *
 * A small SMTP submission client rather than a dependency — the service sends
 * two kinds of short message and nothing else. Implicit TLS (port 465) and
 * STARTTLS (587 and others) are both supported; plain SMTP is only allowed
 * when SMTP_INSECURE is set, which is meant for a local test server.
 *
 * E-mail is optional. Without SMTP_HOST the service still works: accounts are
 * created unverified, Google / Apple sign-in is unaffected, and the admin can
 * hand out a reset link from the admin area.
 */
import { createConnection, type Socket } from 'node:net';
import { connect as tlsConnect } from 'node:tls';
import { randomBytes } from 'node:crypto';
import type { Config } from './config.js';
import type { Locale } from '../shared/report.js';

export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export class MailError extends Error {}

const CRLF = '\r\n';

/** Reads SMTP replies line by line, joining the continuation lines (250-...). */
class SmtpSession {
  private buffer = '';
  private waiting: { resolve(reply: { code: number; text: string }): void; reject(error: Error): void } | null = null;
  private failure: Error | null = null;

  constructor(private socket: Socket) {
    this.attach(socket);
  }

  attach(socket: Socket): void {
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.on('data', (chunk: string) => {
      this.buffer += chunk;
      this.flush();
    });
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new MailError('The mail server closed the connection')));
  }

  private fail(error: Error): void {
    this.failure = error;
    const waiting = this.waiting;
    this.waiting = null;
    waiting?.reject(error);
  }

  private flush(): void {
    if (!this.waiting) return;
    const lines = this.buffer.split(CRLF);
    // The last reply line has a space after the code; earlier ones a hyphen.
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (/^\d{3} /.test(line)) {
        const used = lines.slice(0, i + 1);
        this.buffer = lines.slice(i + 1).join(CRLF);
        const waiting = this.waiting;
        this.waiting = null;
        waiting!.resolve({ code: Number(line.slice(0, 3)), text: used.join(' ') });
        return;
      }
    }
  }

  read(): Promise<{ code: number; text: string }> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.waiting = { resolve, reject };
      this.flush();
    });
  }

  /** Sends a command and checks the reply code. */
  async send(command: string | null, expected: number[]): Promise<{ code: number; text: string }> {
    if (command !== null) this.socket.write(command + CRLF);
    const reply = await this.read();
    if (!expected.includes(reply.code)) {
      throw new MailError(`The mail server answered ${reply.code}: ${reply.text.slice(0, 200)}`);
    }
    return reply;
  }
}

const encodeHeader = (value: string): string =>
  // eslint-disable-next-line no-control-regex
  /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;

/** One header value may never carry a line break into the message. */
const headerSafe = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

export function buildMessage(from: string, mail: Mail, now = new Date(), id = randomBytes(12).toString('hex')): string {
  const domain = from.split('@')[1] ?? 'localhost';
  const headers = [
    `From: ${headerSafe(from)}`,
    `To: ${headerSafe(mail.to)}`,
    `Subject: ${encodeHeader(headerSafe(mail.subject))}`,
    `Date: ${now.toUTCString()}`,
    `Message-ID: <${id}@${domain}>`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    'Auto-Submitted: auto-generated',
  ];
  // Base64 in 76-character lines: safe for any text and any mail server.
  const body = Buffer.from(mail.text, 'utf8').toString('base64').replace(/(.{76})/g, `$1${CRLF}`);
  return `${headers.join(CRLF)}${CRLF}${CRLF}${body}${CRLF}`;
}

/** Whether this deployment can send e-mail at all. */
export const canSendMail = (config: Config): boolean => config.smtp !== null;

export async function sendMail(config: Config, mail: Mail): Promise<void> {
  const smtp = config.smtp;
  if (!smtp) throw new MailError('No mail server is configured');
  const implicitTls = smtp.port === 465;
  const socket: Socket = implicitTls
    ? (tlsConnect({ host: smtp.host, port: smtp.port, servername: smtp.host }) as unknown as Socket)
    : createConnection({ host: smtp.host, port: smtp.port });
  socket.setTimeout(20_000, () => socket.destroy(new MailError('The mail server did not answer in time')));

  const session = new SmtpSession(socket);
  const hostname = 'soh-scanner';
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once(implicitTls ? 'secureConnect' : 'connect', () => resolve());
      socket.once('error', reject);
    });
    await session.send(null, [220]);
    let greeting = await session.send(`EHLO ${hostname}`, [250]);

    let secure = implicitTls;
    if (!implicitTls && /STARTTLS/i.test(greeting.text)) {
      await session.send('STARTTLS', [220]);
      const upgraded = tlsConnect({ socket, servername: smtp.host }) as unknown as Socket;
      await new Promise<void>((resolve, reject) => {
        upgraded.once('secureConnect', () => resolve());
        upgraded.once('error', reject);
      });
      session.attach(upgraded);
      secure = true;
      greeting = await session.send(`EHLO ${hostname}`, [250]);
    }
    if (!secure && !smtp.insecure) {
      throw new MailError('The mail server does not offer STARTTLS; set SMTP_INSECURE=true only for a local test server');
    }

    if (smtp.user) {
      if (/AUTH[ =][^\r\n]*PLAIN/i.test(greeting.text)) {
        const credential = Buffer.from(`\u0000${smtp.user}\u0000${smtp.password}`, 'utf8').toString('base64');
        await session.send(`AUTH PLAIN ${credential}`, [235]);
      } else {
        await session.send('AUTH LOGIN', [334]);
        await session.send(Buffer.from(smtp.user, 'utf8').toString('base64'), [334]);
        await session.send(Buffer.from(smtp.password, 'utf8').toString('base64'), [235]);
      }
    }

    await session.send(`MAIL FROM:<${headerSafe(smtp.from)}>`, [250]);
    await session.send(`RCPT TO:<${headerSafe(mail.to)}>`, [250, 251]);
    await session.send('DATA', [354]);
    // A line of a single dot would end the message early.
    const message = buildMessage(smtp.from, mail).replace(/\r\n\./g, '\r\n..');
    await session.send(`${message}.`, [250]);
    await session.send('QUIT', [221]).catch(() => undefined);
  } finally {
    socket.destroy();
  }
}

// ------------------------------------------------------------- templates

const TEXTS = {
  en: {
    verifySubject: 'Confirm your e-mail address',
    verify: (link: string, company: string) =>
      `Welcome to ${company}.\n\nConfirm your e-mail address to finish setting up your account:\n\n${link}\n\nThe link works for 24 hours. If you did not create an account, ignore this message.\n`,
    resetSubject: 'Reset your password',
    reset: (link: string, company: string) =>
      `Someone asked to reset the password of your ${company} account.\n\nChoose a new password here:\n\n${link}\n\nThe link works for one hour and can be used once. If this was not you, nothing has changed and you can ignore this message.\n`,
  },
  ro: {
    verifySubject: 'Confirmă adresa de e-mail',
    verify: (link: string, company: string) =>
      `Bine ai venit la ${company}.\n\nConfirmă adresa de e-mail pentru a finaliza crearea contului:\n\n${link}\n\nLinkul este valabil 24 de ore. Dacă nu ai creat tu un cont, ignoră acest mesaj.\n`,
    resetSubject: 'Resetează parola',
    reset: (link: string, company: string) =>
      `Cineva a cerut resetarea parolei contului tău ${company}.\n\nAlege o parolă nouă aici:\n\n${link}\n\nLinkul este valabil o oră și poate fi folosit o singură dată. Dacă nu ai fost tu, nu s-a schimbat nimic și poți ignora mesajul.\n`,
  },
} satisfies Record<Locale, Record<string, unknown>>;

export function verificationMail(to: string, link: string, locale: Locale, company: string): Mail {
  const text = TEXTS[locale] ?? TEXTS.en;
  return { to, subject: text.verifySubject, text: text.verify(link, company) };
}

export function resetMail(to: string, link: string, locale: Locale, company: string): Mail {
  const text = TEXTS[locale] ?? TEXTS.en;
  return { to, subject: text.resetSubject, text: text.reset(link, company) };
}
