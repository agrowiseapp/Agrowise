const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const checkAdmin = require("../middleware/check-admin");
const { commentLimiter } = require("../middleware/rateLimiter");
const FeedbackController = require("../controllers/feedback");

// Guests have no token, and the app sends "Bearer null" for them.
const allowGuest = (req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token || token === "null") return next();
  return checkAuth(req, res, next);
};

// [POST] - Send feedback or a report from the app (guests allowed)
// Body: { category, message }
router.post(
  "/",
  commentLimiter,
  allowGuest,
  FeedbackController.create_feedback
);

// [GET] - Get all feedback (admin)
router.get("/", checkAuth, checkAdmin, FeedbackController.get_feedback);

// [PUT] - Mark feedback as resolved (admin)
router.put(
  "/:feedbackId/resolve",
  checkAuth,
  checkAdmin,
  FeedbackController.resolve_feedback
);

module.exports = router;
