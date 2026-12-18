import { z } from "zod";
import type { NextFunction, Request, Response } from "express";
import {
  issueCsrfCookie,
  clearAuthCookies,
  REFRESH_COOKIE_NAME,
  setRefreshTokenCookie,
} from "../../middleware/csrf.js";
import { AppError } from "../../middleware/errorHandler.js";
import * as authService from "./auth.service.js";
import {
  changePasswordSchema,
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  verifyEmailSchema,
} from "./auth.validators.js";

export function getCsrfToken(_req: Request, res: Response): void {
  const csrfToken = issueCsrfCookie(res);
  res.status(200).json({ csrfToken });
}

export async function register(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = registerSchema.parse(req.body);
    const result = await authService.registerUser(input, {
      userAgent: req.header("user-agent"),
      ip: req.ip,
      correlationId: req.correlationId,
    });

    setRefreshTokenCookie(res, result.refreshToken);
    const csrfToken = issueCsrfCookie(res);

    res.status(201).json({
      user: result.user,
      accessToken: result.accessToken,
      csrfToken,
      emailDelivery: result.emailDelivery,
    });
  } catch (error) {
    next(error);
  }
}

export async function login(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = loginSchema.parse(req.body);
    const result = await authService.loginUser(input, {
      userAgent: req.header("user-agent"),
      ip: req.ip,
      correlationId: req.correlationId,
    });

    setRefreshTokenCookie(res, result.refreshToken);
    const csrfToken = issueCsrfCookie(res);

    res.status(200).json({
      user: result.user,
      accessToken: result.accessToken,
      csrfToken,
    });
  } catch (error) {
    next(error);
  }
}

export async function google(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const { idToken } = z.object({ idToken: z.string().min(1).max(8192) }).strict().parse(req.body);
    const result = await authService.googleLogin(idToken, {
      userAgent: req.header("user-agent"), ip: req.ip, correlationId: req.correlationId
    });
    setRefreshTokenCookie(res, result.refreshToken);
    res.status(200).json({ user: result.user, accessToken: result.accessToken, csrfToken: issueCsrfCookie(res) });
  } catch (error) {
    next(error);
  }
}

export async function refresh(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;
    if (!rawRefreshToken) {
      throw new AppError(
        "Refresh token cookie missing.",
        401,
        "MISSING_REFRESH_TOKEN"
      );
    }

    const result = await authService.refreshAuthSession(rawRefreshToken, {
      userAgent: req.header("user-agent"),
      ip: req.ip,
      correlationId: req.correlationId,
    });

    setRefreshTokenCookie(res, result.refreshToken);
    const csrfToken = issueCsrfCookie(res);

    res.status(200).json({
      user: result.user,
      accessToken: result.accessToken,
      csrfToken,
    });
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 401) {
      clearAuthCookies(res);
    }
    next(error);
  }
}

export async function logout(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME] as
      | string
      | undefined;
    await authService.logoutSession(
      rawRefreshToken,
      req.authUser ? String(req.authUser._id) : undefined,
      req.correlationId
    );
    clearAuthCookies(res);
    res.status(200).json({ message: "Signed out successfully." });
  } catch (error) {
    next(error);
  }
}

export async function logoutAll(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await authService.logoutAllSessions(
      String(req.authUser!._id),
      req.correlationId
    );
    clearAuthCookies(res);
    res.status(200).json({ message: "Signed out from all devices." });
  } catch (error) {
    next(error);
  }
}

export function getMe(req: Request, res: Response): void {
  res.status(200).json({
    user: authService.serializeSafeUser(req.authUser!),
  });
}

export async function changePassword(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = changePasswordSchema.parse(req.body);
    const result = await authService.changePassword(
      String(req.authUser!._id),
      input,
      {
        userAgent: req.header("user-agent"),
        ip: req.ip,
        correlationId: req.correlationId,
      }
    );

    setRefreshTokenCookie(res, result.refreshToken);
    const csrfToken = issueCsrfCookie(res);

    res.status(200).json({
      message: "Password updated successfully.",
      accessToken: result.accessToken,
      csrfToken,
    });
  } catch (error) {
    next(error);
  }
}

export async function forgotPassword(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = forgotPasswordSchema.parse(req.body);
    const result = await authService.requestPasswordReset(
      input.email,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function resetPassword(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = resetPasswordSchema.parse(req.body);
    await authService.confirmPasswordReset(input, req.correlationId);
    clearAuthCookies(res);
    res.status(200).json({
      message: "Password has been reset. Please sign in with your new password.",
    });
  } catch (error) {
    next(error);
  }
}

export async function verifyEmail(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = verifyEmailSchema.parse(req.body);
    await authService.verifyEmailToken(input.token, req.correlationId);
    res.status(200).json({ message: "Email verified successfully." });
  } catch (error) {
    next(error);
  }
}

export async function resendVerification(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const input = resendVerificationSchema.parse(req.body);
    const result = await authService.resendEmailVerification(
      input.email,
      req.correlationId
    );
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
}

export async function getSessions(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const sessions = await authService.listUserSessions(String(req.authUser!._id));
    res.status(200).json({ sessions });
  } catch (error) {
    next(error);
  }
}

export async function revokeSession(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    await authService.revokeUserSessionById(
      String(req.authUser!._id),
      String(req.params.id),
      req.correlationId
    );
    res.status(200).json({ message: "Session revoked." });
  } catch (error) {
    next(error);
  }
}
