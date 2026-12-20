const User = require("../models/user");
const { createResponse } = require("../utils/responseUtils");

// Must run after check-auth, which sets req.userData.
module.exports = async (req, res, next) => {
  try {
    const user = await User.findById(req.userData.userId, "isAdmin");
    if (!user?.isAdmin) {
      return res.status(403).json(createResponse("error", 1, "Admins only"));
    }
    next();
  } catch (error) {
    next(error);
  }
};
