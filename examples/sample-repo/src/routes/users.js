const express = require("express");
const { UserNotFoundError } = require("../services/users");

function asyncHandler(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function toPublic(user) {
  return {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    createdAt: user.createdAt,
  };
}

function createUserRouter(service, logger) {
  const router = express.Router();

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const { email, displayName } = req.body ?? {};
      if (typeof email !== "string" || typeof displayName !== "string") {
        res.status(400).json({ error: "email and displayName are required" });
        return;
      }
      const user = await service.create({ email, displayName });
      logger.info({ userId: user.id }, "user created");
      res.status(201).json(toPublic(user));
    }),
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      try {
        const user = await service.get(req.params.id);
        res.json(toPublic(user));
      } catch (error) {
        if (error instanceof UserNotFoundError) {
          res.status(404).json({ error: error.message });
          return;
        }
        throw error;
      }
    }),
  );

  router.delete(
    "/:id",
    asyncHandler(async (req, res) => {
      await service.disable(req.params.id);
      logger.warn({ userId: req.params.id }, "user disabled");
      res.status(204).end();
    }),
  );

  return router;
}

module.exports = { createUserRouter, toPublic };
