import ApiError from "../utils/ApiError.js";

export const PAYPAL_BASE_URL =
  process.env.PAYPAL_BASE_URL || "https://api-m.sandbox.paypal.com";

let cachedToken = null;
let tokenExpiresAt = 0;

// Fetches & caches PayPal OAuth2 Bearer token (~9 hours) using native Node fetch()
export const getPayPalAccessToken = async () => {
  if (cachedToken && Date.now() < tokenExpiresAt) {
    return cachedToken;
  }

  const basicAuth = Buffer.from(
    `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_SECRET}`,
  ).toString("base64");

  const res = await fetch(`${PAYPAL_BASE_URL}/v1/oauth2/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${basicAuth}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  if (!res.ok) {
    throw new ApiError(502, "Failed to authenticate with PayPal gateway");
  }

  const data = await res.json();
  cachedToken = data.access_token;
  // Refresh 60 seconds before actual expiry so requests never fail mid-flight
  tokenExpiresAt = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
};
