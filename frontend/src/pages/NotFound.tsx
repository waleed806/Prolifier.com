import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  const navigate = useNavigate();
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-background px-6 text-center">
      <img src="/Prolifier-Logo.png" className="h-12 w-12 object-contain mb-6" alt="Prolifier" />
      <h1 className="text-6xl font-bold text-foreground mb-3">404</h1>
      <p className="text-lg text-muted-foreground mb-1">Page not found</p>
      <p className="text-sm text-muted-foreground mb-8 max-w-xs">
        The page you're looking for doesn't exist or has been moved.
      </p>
      <div className="flex gap-3">
        <Button onClick={() => navigate(-1)} variant="outline">Go back</Button>
        <Button onClick={() => navigate("/feed")}>Go to Feed</Button>
      </div>
    </div>
  );
}
