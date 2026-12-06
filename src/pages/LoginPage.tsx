import BlurBox from '@common/BlurBox';
import {
  Box,
  Image,
  Button,
  Center,
  Stack,
  Title,
  useMantineTheme,
  TextInput,
  Anchor,
  Text,
  PasswordInput,
  Tabs,
} from '@mantine/core';
import GoogleIcon from '../assets/images/google-icon.png';
import DicordIcon from '../assets/images/discord-icon.png';
import GitHubIcon from '../assets/images/github-icon.png';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { sessionState } from '@atoms/supabaseAtoms';
import { useAtom, useAtomValue } from 'jotai';
import { useEffect, useState } from 'react';
import { setPageTitle } from '@utils/document-change';
import { signInWithOAuthProvider } from '@auth/campaign-auth';
import { clearUserData } from '@auth/user-manager';
import { IconMail } from '@tabler/icons-react';
import { supabase } from '../main';
import { set } from 'node_modules/cypress/types/lodash';

export function Component() {
  setPageTitle('Login');

  const theme = useMantineTheme();
  const navigate = useNavigate();
  const [session, setSession] = useAtom(sessionState);

  const [searchParams] = useSearchParams();
  useEffect(() => {
    if (!session) return;
    const redirect = searchParams.get('redirect');
    if (redirect) {
      navigate(`/${redirect}`);
    } else {
      navigate('/');
    }
  }, [session]);

  useEffect(() => {
    clearUserData();
  }, []);

  const [pageType, _setPageType] = useState<'signin' | 'register' | 'forgot-password'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const changePageType = (type: 'signin' | 'register' | 'forgot-password') => {
    setError(null);
    setMessage(null);
    setEmail('');
    setPassword('');
    setPasswordConfirm('');
    _setPageType(type);
  };

  const signinSection = () => {
    return (
      <form
        method='post'
        autoComplete='on'
        onSubmit={async (event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          const submittedEmail = String(data.get('email') ?? '').trim();
          const submittedPassword = String(data.get('password') ?? '');
          setEmail(submittedEmail);
          setPassword(submittedPassword);

          if (!submittedEmail || !submittedPassword) {
            setError('Email and password are required.');
            return;
          }
          if (!submittedEmail.includes('@')) {
            setError('Please enter a valid email address.');
            return;
          }

          const { data: authData, error: authError } = await supabase.auth.signInWithPassword({
            email: submittedEmail,
            password: submittedPassword,
          });

          if (authError) {
            if (authError.code === 'invalid_credentials') {
              setError('Invalid email or password. Please try again.');
            } else if (authError.code === 'user_not_found') {
              setError('No user found with this email. Please register.');
            } else {
              setError(authError.message);
            }
          } else {
            setError(null);
          }

          if (authData.user) {
            setEmail('');
            setPassword('');
          }
        }}
      >
      <Stack>
        <Title order={5} pb={0} ta='center' c='gray'>
          Sign in to continue
        </Title>
        <Tabs defaultValue='email' variant='pills' color='gray'>
          <Tabs.List grow>
            <Tabs.Tab value='email'>Email</Tabs.Tab>
            <Tabs.Tab value='oauth'>OAuth</Tabs.Tab>
          </Tabs.List>
          <Tabs.Panel value='oauth' pt='md'>
            <Stack gap={10}>
              <Button
                type='button'
                color='dark'
                leftSection={<Image radius='md' h={20} src={GoogleIcon} alt='Google Icon' />}
                onClick={() => {
                  void signInWithOAuthProvider('google');
                }}
              >
                Sign in with Google
              </Button>
              <Button
                type='button'
                color='dark'
                leftSection={<Image radius='md' h={15} src={DicordIcon} alt='Dicord Icon' />}
                onClick={() => {
                  void signInWithOAuthProvider('discord');
                }}
              >
                Sign in with Discord
              </Button>
              <Button
                type='button'
                color='dark'
                leftSection={<Image radius='md' h={20} src={GitHubIcon} alt='GitHub Icon' />}
                onClick={() => {
                  void signInWithOAuthProvider('github');
                }}
              >
                Sign in with GitHub
              </Button>
            </Stack>
          </Tabs.Panel>
          <Tabs.Panel value='email' pt='md'>
            <Stack gap={10}>
              <Stack gap={0}>
                <TextInput
                  name='email'
                  type='email'
                  autoComplete='username'
                  label='Email address'
                  placeholder='Your email address'
                  value={email}
                  onChange={(e) => setEmail(e.currentTarget.value)}
                />
                <PasswordInput
                  name='password'
                  autoComplete='current-password'
                  label='Password'
                  placeholder='Your password'
                  value={password}
                  onChange={(e) => setPassword(e.currentTarget.value)}
                />
              </Stack>
              <Button
                type='submit'
                color='dark'
                leftSection={<IconMail size={20} color='#6e7173' />}
              >
                Sign in with Email
              </Button>
            </Stack>
          </Tabs.Panel>
        </Tabs>
        {error && (
          <Text c='red' ta='center' size='sm'>
            {error}
          </Text>
        )}
        {message && (
          <Text c='blue' ta='center' size='sm'>
            {message}
          </Text>
        )}
        <Anchor underline='always' onClick={() => changePageType('forgot-password')} c='dimmed' ta='center' size='sm'>
          Forgot your password?
        </Anchor>
        <Anchor underline='always' onClick={() => changePageType('register')} c='dimmed' ta='center' size='sm'>
          Don't have an account? Sign up
        </Anchor>
      </Stack>
      </form>
    );
  };

  const registerSection = () => {
    return (
      <Stack>
        <Stack gap={10}>
          <Stack gap={0}>
            <TextInput
              name='email'
              label='Email address'
              placeholder='Your email address'
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
            <PasswordInput
              name='password'
              label='Password'
              placeholder='Your password'
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
            <PasswordInput
              label='Confirm Password'
              placeholder='Confirm your password'
              value={passwordConfirm}
              onChange={(e) => setPasswordConfirm(e.currentTarget.value)}
            />
          </Stack>
          <Button
            color='dark'
            onClick={async () => {
              if (!email || !password) {
                setError('Email and password are required.');
                return;
              }
              if (password.length < 6) {
                setError('Password must be at least 6 characters long.');
                return;
              }
              if (!email.includes('@')) {
                setError('Please enter a valid email address.');
                return;
              }
              if (password !== passwordConfirm) {
                setError('Passwords do not match.');
                return;
              }

              // Attempt to register the user
              const { data, error } = await supabase.auth.signUp({
                email,
                password,
              });

              if (error) {
                if (error.code === 'email_exists') {
                  setError('An account with this email already exists. Please sign in.');
                } else {
                  setError(error.message);
                }
              } else {
                setError(null);
              }

              console.log('Register in data:', data);

              if (data.user) {
                if (!data.user.user_metadata.email_verified) {
                  setMessage('A verification email has been sent to your email address. Please check your inbox.');
                  setEmail('');
                  setPassword('');
                  setPasswordConfirm('');
                }
              }
            }}
          >
            Register
          </Button>
          {error && (
            <Text c='red' ta='center' size='sm'>
              {error}
            </Text>
          )}
          {message && (
            <Text c='blue' ta='center' size='sm'>
              {message}
            </Text>
          )}
          <Anchor underline='always' onClick={() => changePageType('signin')} c='dimmed' ta='center' size='sm'>
            Already have an account? Sign in
          </Anchor>
        </Stack>
      </Stack>
    );
  };

  const forgotPasswordSection = () => {
    return (
      <Stack>
        <Stack gap={10}>
          <Stack gap={0}>
            <TextInput
              name='email'
              label='Email address'
              placeholder='Your email address'
              value={email}
              onChange={(e) => setEmail(e.currentTarget.value)}
            />
          </Stack>
          <Button
            color='dark'
            onClick={async () => {
              if (!email) {
                setError('Email is required.');
                return;
              }
              if (!email.includes('@')) {
                setError('Please enter a valid email address.');
                return;
              }

              // Attempt to send a password reset email
              const { data, error } = await supabase.auth.resetPasswordForEmail(email, {
                redirectTo: `${window.location.origin}/update-password`,
              });

              if (error) {
                setError(error.message);
              } else {
                setError(null);
              }

              setEmail('');
              setMessage('A password reset email has been sent. Please check your inbox.');
            }}
          >
            Send Reset Email
          </Button>
          {error && (
            <Text c='red' ta='center' size='sm'>
              {error}
            </Text>
          )}
          {message && (
            <Text c='blue' ta='center' size='sm'>
              {message}
            </Text>
          )}
          <Anchor underline='always' onClick={() => changePageType('signin')} c='dimmed' ta='center' size='sm'>
            Know your password? Sign in
          </Anchor>
        </Stack>
      </Stack>
    );
  };

  return (
    <>
      <Center>
        <BlurBox w={350} p='lg'>
          <Center>
            <Box w={250}>
              {pageType === 'signin' && signinSection()}
              {pageType === 'register' && registerSection()}
              {pageType === 'forgot-password' && forgotPasswordSection()}
            </Box>
          </Center>
        </BlurBox>
      </Center>
    </>
  );
}
