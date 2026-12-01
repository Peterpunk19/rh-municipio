import axios, { type AxiosInstance } from "axios";

const http: AxiosInstance = axios.create({
  baseURL:
    typeof window !== "undefined"
      ? "/"
      : process.env.INTERNAL_BASE_URL ??
      process.env.NEXT_PUBLIC_BASE_URL ??
      "http://localhost:3000",

  headers: {
    "Content-Type": "application/json",
  },

  timeout: 20000,
});

// Request interceptor
http.interceptors.request.use((config) => {
  if (typeof window !== "undefined") {
    const token = window.localStorage.getItem("authjs.session-token");

    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
  }

  return config;
});

// Response interceptor
http.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error)) {
      return Promise.reject(
        error.response?.data ?? error.message ?? "Service Error"
      );
    }

    return Promise.reject("Service Error");
  }
);

export default http;