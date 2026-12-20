const express = require("express");
const router = express.Router();
const checkAuth = require("../middleware/check-auth");
const checkAdmin = require("../middleware/check-admin");
const FeedbackController = require("../controllers/feedback");

// [POST] - Send feedback or a report from the app
// Body: { category, message }
router.post("/", checkAuth, FeedbackController.create_feedback);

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
