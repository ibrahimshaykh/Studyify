import mongoose from "mongoose";

declare global {
  // eslint-disable-next-line no-var
  var _mongooseConn: Promise<typeof mongoose> | undefined;
}

export function connectDB(): Promise<typeof mongoose> {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    return Promise.reject(
      new Error("MONGODB_URI is not set — add it to .env.local")
    );
  }

  if (!global._mongooseConn) {
    global._mongooseConn = mongoose.connect(uri).catch((err) => {
      global._mongooseConn = undefined;
      throw err;
    });
  }
  return global._mongooseConn;
}
