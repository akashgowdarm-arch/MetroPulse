import crypto from "node:crypto";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import type { UserRole } from "../models/User.model.js";

export interface AccessTokenPayload {
  sub: string;
  role: UserRole;
  tokenVersion: number;
  tokenType: "access";
  jti: string;
  iss: string;
  aud: string;
  iat?: number;
  exp?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  familyId: string;
  tokenVersion: number;
  tokenType: "refresh";
  jti: string;
  iss: string;
  aud: string;
  iat?: number;
  exp?: number;
}

export function signAccessToken(input: {
  userId: string;
  role: UserRole;
  tokenVersion: number;
}): string {
  const options: SignOptions = {
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as SignOptions["expiresIn"],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    jwtid: crypto.randomUUID(),
  };

  return jwt.sign(
    {
      sub: input.userId,
      role: input.role,
      tokenVersion: input.tokenVersion,
      tokenType: "access",
    },
    env.JWT_ACCESS_SECRET,
    options
  );
}

export function signRefreshToken(input: {
  userId: string;
  familyId: string;
  tokenVersion: number;
}): string {
  const options: SignOptions = {
    expiresIn: `${env.JWT_REFRESH_EXPIRES_DAYS}d` as SignOptions["expiresIn"],
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
    jwtid: crypto.randomUUID(),
  };

  return jwt.sign(
    {
      sub: input.userId,
      familyId: input.familyId,
      tokenVersion: input.tokenVersion,
      tokenType: "refresh",
    },
    env.JWT_REFRESH_SECRET,
    options
  );
}

export function verifyAccessToken(token: string): AccessTokenPayload {
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, {
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  }) as AccessTokenPayload;

  if (!decoded || decoded.tokenType !== "access" || !decoded.sub) {
    throw new Error("Invalid access token type");
  }
  return decoded;
}

export function verifyRefreshToken(token: string): RefreshTokenPayload {
  const decoded = jwt.verify(token, env.JWT_REFRESH_SECRET, {
    issuer: env.JWT_ISSUER,
    audience: env.JWT_AUDIENCE,
  }) as RefreshTokenPayload;

  if (
    !decoded ||
    decoded.tokenType !== "refresh" ||
    !decoded.sub ||
    !decoded.familyId
  ) {
    throw new Error("Invalid refresh token type");
  }
  return decoded;
}
