const Feedback = require("../models/feedback");
const { createResponse } = require("../utils/responseUtils");

exports.create_feedback = async (req, res, next) => {
  try {
    const { category, message } = req.body;

    const feedback = await Feedback.create({
      userId: req.userData?.userId,
      category,
      message,
    });

    return res
      .status(201)
      .json(createResponse("success", 0, "Feedback sent", { id: feedback._id }));
  } catch (error) {
    if (error.name === "ValidationError") {
      return res.status(400).json(createResponse("error", 1, error.message));
    }
    next(error);
  }
};

exports.get_feedback = async (req, res, next) => {
  try {
    const feedback = await Feedback.find()
      .populate("userId", "firstName lastName email phone")
      .sort({ createdAt: -1 });

    return res
      .status(200)
      .json(createResponse("success", 0, "Feedback returned", { feedback }));
  } catch (error) {
    next(error);
  }
};

exports.resolve_feedback = async (req, res, next) => {
  try {
    const feedback = await Feedback.findByIdAndUpdate(
      req.params.feedbackId,
      {
        status: "resolved",
        resolvedBy: req.userData.userId,
        resolvedAt: new Date(),
      },
      { new: true }
    );

    if (!feedback) {
      return res
        .status(404)
        .json(createResponse("error", 1, "Feedback not found"));
    }

    return res
      .status(200)
      .json(createResponse("success", 0, "Feedback resolved", feedback));
  } catch (error) {
    next(error);
  }
};
