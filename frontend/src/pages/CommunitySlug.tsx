import { useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";

export default function CommunitySlug() {
  const { slug } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  useEffect(() => {
    navigate(`/communities/${slug}`, { replace: true });
  }, [slug, navigate]);

  return null;
}
