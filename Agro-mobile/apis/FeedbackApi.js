import { returnUrl } from "./settings/returnUrl";

const Feedback_url = "/feedback";

export async function sendFeedbackApi(bodyObject, token) {
  const url = (await returnUrl()) + Feedback_url;

  return await fetch(url, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
    },
    body: JSON.stringify(bodyObject),
  });
}
