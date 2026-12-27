/**
 * Apps such as LinkedIn open links in a browser of their own, and Google refuses to sign anyone
 * in there (it calls this `disallowed_useragent`). Saying so first beats sending people into an error.
 */
const IN_APP = /LinkedInApp|FBAN|FBAV|FB_IAB|Instagram|Snapchat|Twitter|TikTok|musical_ly|BytedanceWebview|MicroMessenger|; wv\)/;

export function isInAppBrowser(userAgent: string | null): boolean {
  return IN_APP.test(userAgent ?? "");
}
