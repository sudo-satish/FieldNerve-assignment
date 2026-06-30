import { AppDataSource } from "../../config/db";
import { User } from "../users/user.entity";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";

export class AuthService {
  private userRepository = AppDataSource.getRepository(User);
  private static blacklist = new Set<string>();

  private getAccessSecret(): string {
    return process.env.JWT_ACCESS_SECRET || "default_access_secret";
  }

  private getRefreshSecret(): string {
    return process.env.JWT_REFRESH_SECRET || "default_refresh_secret";
  }

  private getAccessExpiry(): string {
    return process.env.JWT_ACCESS_EXPIRY || "15m";
  }

  private getRefreshExpiry(): string {
    return process.env.JWT_REFRESH_EXPIRY || "7d";
  }

  async register(name: string, email: string, password: string): Promise<User> {
    const hashedPassword = await bcrypt.hash(password, 10);
    const user = new User();
    user.name = name;
    user.email = email;
    user.password = hashedPassword;
    
    return this.userRepository.save(user);
  }

  async login(email: string, password: string): Promise<{ user: User; accessToken: string; refreshToken: string } | null> {
    // Explicitly select the password field since it is configured with select: false
    const user = await this.userRepository
      .createQueryBuilder("user")
      .addSelect("user.password")
      .where("user.email = :email", { email })
      .getOne();

    if (!user) {
      return null;
    }

    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid) {
      return null;
    }

    // Hide password before returning the user object
    delete (user as any).password;

    const accessToken = this.generateAccessToken(user.id, user.email);
    const refreshToken = this.generateRefreshToken(user.id, user.email);

    return { user, accessToken, refreshToken };
  }

  async refresh(refreshToken: string): Promise<string | null> {
    if (this.isBlacklisted(refreshToken)) {
      return null;
    }

    try {
      const decoded = jwt.verify(refreshToken, this.getRefreshSecret()) as { id: number; email: string };
      return this.generateAccessToken(decoded.id, decoded.email);
    } catch {
      return null;
    }
  }

  logout(accessToken?: string, refreshToken?: string): void {
    if (accessToken) {
      AuthService.blacklist.add(accessToken);
    }
    if (refreshToken) {
      AuthService.blacklist.add(refreshToken);
    }
  }

  isBlacklisted(token: string): boolean {
    return AuthService.blacklist.has(token);
  }

  private generateAccessToken(id: number, email: string): string {
    return jwt.sign({ id, email }, this.getAccessSecret(), {
      expiresIn: this.getAccessExpiry() as any,
    });
  }

  private generateRefreshToken(id: number, email: string): string {
    return jwt.sign({ id, email }, this.getRefreshSecret(), {
      expiresIn: this.getRefreshExpiry() as any,
    });
  }
}
