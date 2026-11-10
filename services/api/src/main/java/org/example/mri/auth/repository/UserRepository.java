package org.example.mri.auth.repository;

import java.util.Optional;
import java.util.UUID;
import org.example.mri.auth.entity.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

@Repository
public interface UserRepository extends JpaRepository<User, UUID> {

  // Case-insensitive lookup matches the lower() index on the DB
  @Query("SELECT u FROM User u WHERE lower(u.username) = lower(:username)")
  Optional<User> findByUsernameCaseInsensitive(@Param("username") String username);

  @Query("SELECT u FROM User u WHERE lower(u.email) = lower(:email)")
  Optional<User> findByEmailCaseInsensitive(@Param("email") String email);

  boolean existsByUsernameIgnoreCase(String username);

  boolean existsByEmailIgnoreCase(String email);
}
