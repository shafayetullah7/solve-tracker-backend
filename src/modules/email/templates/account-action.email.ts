type AccountAction = {
  heading: string;
  description: string;
  button: string;
  expiresInMinutes: number;
  url: URL;
};

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

export function accountActionEmail({
  heading,
  description,
  button,
  expiresInMinutes,
  url,
}: AccountAction): { html: string; text: string } {
  const actionUrl = url.href;
  const href = escapeHtml(actionUrl);
  const expiry = `This link expires in ${expiresInMinutes} minutes.`;
  const ignore = 'If you didn’t request this, you can ignore this email.';

  return {
    text: `Practice\n\n${heading}\n${description}\n\n${button}: ${actionUrl}\n\n${expiry} ${ignore}`,
    html: `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(heading)} | Practice</title>
</head>
<body style="margin:0;background-color:#edf4f1;color:#172a25;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#edf4f1;">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#ffffff;border:1px solid #d5e4de;border-radius:16px;">
        <tr><td style="padding:28px 28px 22px;border-bottom:1px solid #e3eee9;">
          <table role="presentation" cellspacing="0" cellpadding="0">
            <tr>
              <td valign="middle" style="padding-right:10px;">
                <table role="presentation" aria-hidden="true" cellspacing="0" cellpadding="0">
                  <tr>
                    <td valign="bottom" style="padding-right:3px;"><div style="width:6px;height:11px;border-radius:2px;background-color:#11665a;font-size:0;line-height:0;">&nbsp;</div></td>
                    <td valign="bottom" style="padding-right:3px;"><div style="width:6px;height:16px;border-radius:2px;background-color:#11665a;font-size:0;line-height:0;">&nbsp;</div></td>
                    <td valign="bottom">
                      <div style="width:4px;height:4px;margin:0 auto 2px;border-radius:50%;background-color:#11665a;font-size:0;line-height:0;">&nbsp;</div>
                      <div style="width:6px;height:21px;border-radius:2px;background-color:#11665a;font-size:0;line-height:0;">&nbsp;</div>
                    </td>
                  </tr>
                </table>
              </td>
              <td valign="middle" style="font-size:24px;line-height:28px;font-weight:bold;color:#11665a;">Practice</td>
            </tr>
          </table>
        </td></tr>
        <tr><td style="padding:28px;">
          <h1 style="margin:0 0 12px;font-size:28px;line-height:34px;letter-spacing:-0.5px;color:#172a25;">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 24px;color:#435950;font-size:16px;line-height:25px;">${escapeHtml(description)}</p>
          <table role="presentation" cellspacing="0" cellpadding="0">
            <tr><td bgcolor="#11665a" style="border-radius:8px;">
              <a href="${href}" style="display:inline-block;border:1px solid #11665a;border-radius:8px;padding:13px 20px;color:#ffffff;font-size:16px;line-height:20px;font-weight:bold;text-decoration:none;">${escapeHtml(button)}</a>
            </td></tr>
          </table>
          <p style="margin:18px 0 0;color:#435950;font-size:14px;line-height:22px;">${expiry}</p>
        </td></tr>
        <tr><td style="padding:20px 28px 24px;background-color:#f7faf8;border-top:1px solid #e3eee9;border-radius:0 0 16px 16px;">
          <p style="margin:0 0 6px;color:#435950;font-size:13px;line-height:20px;">If the button doesn’t work, copy this link into your browser.</p>
          <p style="margin:0 0 12px;font-size:13px;line-height:20px;">
            <a href="${href}" style="color:#11665a;word-break:break-all;overflow-wrap:anywhere;">${href}</a>
          </p>
          <p style="margin:0;color:#435950;font-size:13px;line-height:20px;">${ignore}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`,
  };
}
