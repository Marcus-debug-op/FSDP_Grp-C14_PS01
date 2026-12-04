// CONTROLLER: an existing member sets their password from the email link (FSDP-88).
// POST /api/auth/setup-account/check  { token }            -> is the link still usable?
// POST /api/auth/setup-account        { token, password }  -> saves the password and signs them in
import bcrypt from "bcryptjs";
import * as Tokens from "../model/accountTokenModel.js";
import { createToken, publicUser } from "./authController.js";

const BAD_LINK_MESSAGE = "This setup link has expired or has already been used. Please contact your dojo to send you a new one.";

export async function checkSetupToken(req, res, next) {
  try {
    const token = req.body?.token;
    const valid = Tokens.isTokenFormat(token) && (await Tokens.isValid(token, "account_setup"));
    res.set("Cache-Control", "no-store");
    res.json({ valid, ...(valid ? {} : { message: BAD_LINK_MESSAGE }) });
  } catch (err) { next(err); }
}

export async function setupAccount(req, res, next) {
  try {
    const token = req.body?.token;
    const password = typeof req.body?.password === "string" ? req.body.password : "";
    if (!Tokens.isTokenFormat(token)) return res.status(400).json({ message: BAD_LINK_MESSAGE });
    // Same rule as sign-up (authController.js).
    if (password.length < 8 || password.length > 72) {
      return res.status(400).json({ message: "Password must be 8–72 characters." });
    }
    const user = await Tokens.setupAccount(token, await bcrypt.hash(password, 10));
    if (!user) return res.status(400).json({ message: BAD_LINK_MESSAGE });
    res.set("Cache-Control", "no-store");
    // Signed in straight away, like after sign-up.
    res.json({ token: createToken(user), user: publicUser(user) });
  } catch (err) { next(err); }
}
