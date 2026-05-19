import { useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";

export default function PostRedirect() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    navigate(`/feed?post=${id}`, { replace: true });
  }, [id, navigate]);

  return null;
}
