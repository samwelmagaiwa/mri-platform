package org.example.mri.security;

import java.util.List;
import java.util.UUID;
import org.example.mri.auth.entity.User;
import org.example.mri.auth.repository.UserRepository;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.security.core.userdetails.UserDetailsService;
import org.springframework.security.core.userdetails.UsernameNotFoundException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class MriUserDetailsService implements UserDetailsService {

  private final UserRepository userRepo;

  public MriUserDetailsService(UserRepository userRepo) {
    this.userRepo = userRepo;
  }

  @Override
  @Transactional(readOnly = true)
  public UserDetails loadUserByUsername(String username) throws UsernameNotFoundException {
    User user =
        userRepo
            .findByUsernameCaseInsensitive(username)
            .orElseThrow(() -> new UsernameNotFoundException("User not found"));

    List<SimpleGrantedAuthority> authorities =
        user.getRoles().stream()
            .map(r -> new SimpleGrantedAuthority("ROLE_" + r.getName()))
            .toList();

    return new org.springframework.security.core.userdetails.User(
        user.getUsername(), user.getPasswordHash(), user.isActive(), true, true, !user.isLocked(), authorities);
  }

  @Transactional(readOnly = true)
  public UserDetails loadUserById(UUID userId) {
    User user =
        userRepo
            .findById(userId)
            .orElseThrow(() -> new UsernameNotFoundException("User not found"));

    List<SimpleGrantedAuthority> authorities =
        user.getRoles().stream()
            .map(r -> new SimpleGrantedAuthority("ROLE_" + r.getName()))
            .toList();

    return new org.springframework.security.core.userdetails.User(
        user.getUsername(), user.getPasswordHash(), user.isActive(), true, true, !user.isLocked(), authorities);
  }
}
