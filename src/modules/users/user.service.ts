import { AppDataSource } from "../../config/db";
import { User } from "./user.entity";
import bcrypt from "bcryptjs";

export class UserService {
  private userRepository = AppDataSource.getRepository(User);

  async getAll(): Promise<User[]> {
    return this.userRepository.find();
  }

  async getById(id: number): Promise<User | null> {
    return this.userRepository.findOneBy({ id });
  }

  async getByEmail(email: string): Promise<User | null> {
    return this.userRepository.findOneBy({ email });
  }

  async create(name: string, email: string, password?: string): Promise<User> {
    const user = new User();
    user.name = name;
    user.email = email;
    
    // Hash password if supplied (otherwise default empty password to prevent crash on non-null)
    const rawPassword = password || "default_secure_password_123";
    user.password = await bcrypt.hash(rawPassword, 10);
    
    return this.userRepository.save(user);
  }

  async delete(user: User): Promise<User> {
    return this.userRepository.remove(user);
  }
}
