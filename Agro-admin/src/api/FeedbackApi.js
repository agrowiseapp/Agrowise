import { returnUrl } from "./settings/returnUrl";

const Feedback_url = "/feedback";

const headers = (token) => ({
  Accept: "application/json",
  "Content-Type": "application/json",
  Authorization: "Bearer " + token,
});

export async function getFeedbackApi(apiUrl, token) {
  return await fetch(returnUrl(apiUrl) + Feedback_url, {
    method: "GET",
    headers: headers(token),
  });
}

export async function resolveFeedbackApi(apiUrl, feedbackId, token) {
  return await fetch(
    returnUrl(apiUrl) + Feedback_url + "/" + feedbackId + "/resolve",
    { method: "PUT", headers: headers(token) }
  );
}
