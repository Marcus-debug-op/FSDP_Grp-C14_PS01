import jwt from "jsonwebtoken";

export function tokenFor(user) {
  return jwt.sign({ id: user.id, role: user.role }, process.env.JWT_SECRET, { expiresIn: "1h" });
}

export function bearer(user) {
  return { Authorization: `Bearer ${tokenFor(user)}` };
}
